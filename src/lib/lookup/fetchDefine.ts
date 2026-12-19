import { DEFINITION_SCHEMA_VERSION, LOOKUP_FETCH_TIMEOUT_MS } from "@/lib/config";
import {
  getCachedDefinition,
  putCachedDefinition,
} from "@/lib/db/definitionsDb";
import { isAnyLanguage } from "@/lib/languages/types";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
import { normaliseHeadwords } from "@/lib/text/words";
import { entriesHaveLanguage } from "@/lib/wiktapi/entryLanguage";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

export class DefineError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DefineError";
    this.status = status;
  }
}

export type FetchDefineOptions = {
  /** Skip the session cache and ask again. IndexedDB hits are still used. */
  bypassSession?: boolean;
};

const sessionCache = new Map<string, TrimmedWordResponse>();

function cacheKey(lang: string, word: string): string {
  return `${lang}\0${word}`;
}

export function clearDefineCache(): void {
  sessionCache.clear();
}

export async function fetchDefine(
  word: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<TrimmedWordResponse> {
  const key = cacheKey(lang, word);
  if (!options?.bypassSession) {
    const cached = sessionCache.get(key);
    if (cached) return cached;
  }

  try {
    const stored = await getCachedDefinition(lang, word);
    if (stored) {
      if (stored.entries.length > 0) {
        sessionCache.set(key, stored);
      }
      return stored;
    }
  } catch {
    // IndexedDB unavailable — fall through to network.
  }

  const url = new URL("/api/define", window.location.origin);
  url.searchParams.set("word", word);
  url.searchParams.set("lang", lang);
  url.searchParams.set("v", String(DEFINITION_SCHEMA_VERSION));

  let response: Response;
  try {
    response = await fetchWithDeadline(url, undefined, LOOKUP_FETCH_TIMEOUT_MS);
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new DefineError("The definition request timed out. Try again.", 504);
    }
    throw new DefineError("Network error fetching definition.", 0);
  }

  if (response.status === 404) {
    return {
      word,
      edition: "en",
      entries: [],
    };
  }

  if (response.status === 429) {
    throw new DefineError("Too many requests. Try again in a moment.", 429);
  }

  if (!response.ok) {
    throw new DefineError(
      `Definition request failed (${response.status}).`,
      response.status,
    );
  }

  const data = (await response.json()) as TrimmedWordResponse;
  // Any without a language name is shown once and fetched again next time.
  const labeled = !isAnyLanguage(lang) || entriesHaveLanguage(data.entries);
  if (labeled && data.entries.length > 0) {
    sessionCache.set(key, data);
  }

  if (labeled && data.entries.length > 0) {
    try {
      await putCachedDefinition(lang, data, word);
    } catch {
      // Cache write failed — still return the network result.
    }
  }

  return data;
}

/**
 * Try each candidate headword and keep the first response that has entries.
 * The returned `word` is Wiktapi's page title, which history and context use.
 */
export async function fetchFirstHit(
  surface: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<TrimmedWordResponse | null> {
  for (const headword of normaliseHeadwords(surface, lang)) {
    const response = await fetchDefine(headword, lang, options);
    if (response.entries.length > 0) return response;
  }
  return null;
}
