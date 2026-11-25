import { LOOKUP_FETCH_TIMEOUT_MS } from "@/lib/config";
import { getDefinition, putDefinition } from "@/lib/db/definitions";
import { scopeWritable, type DbScope } from "@/lib/db/scope";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
import { readSessionCache, storeDefineInSession } from "@/lib/lookup/chain";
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
  /** Skip the in-memory map and ask again. IndexedDB hits are still used. */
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
  scope: DbScope,
  word: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<TrimmedWordResponse> {
  const key = cacheKey(lang, word);
  if (readSessionCache(Boolean(options?.bypassSession))) {
    const cached = sessionCache.get(key);
    if (cached) return cached;
  }

  try {
    const stored = await getDefinition(scope.db, lang, word);
    if (stored) {
      if (storeDefineInSession(stored.entries.length)) sessionCache.set(key, stored);
      return stored;
    }
  } catch {
    // IndexedDB unavailable — fall through to network.
  }

  const url = new URL("/api/define", window.location.origin);
  url.searchParams.set("word", word);
  url.searchParams.set("lang", lang);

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
  if (storeDefineInSession(data.entries.length)) sessionCache.set(key, data);

  if (data.entries.length > 0 && scopeWritable(scope)) {
    try {
      await putDefinition(scope.db, lang, data, word);
    } catch {
      // Cache write failed — still return the network result.
    }
  }

  return data;
}
