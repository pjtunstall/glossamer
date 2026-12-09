import { EDITION, LOOKUP_FETCH_TIMEOUT_MS, WIKTAPI_MAX_BODY_BYTES } from "@/lib/config";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
import {
  stampEntryLanguages,
  wordEntriesNeedLanguage,
} from "./entryLanguage";
import { acquireWiktapiSlot } from "./rateLimit";
import { readCappedJson } from "./readBody";
import {
  WIKTAPI_USER_AGENT,
  WiktapiError,
  wiktapiBaseUrl,
} from "./shared";
import { trimWordResponse } from "./trim";
import type { TrimmedWordResponse } from "./types";

export { WiktapiError };

const JSON_HEADERS = {
  Accept: "application/json",
  "User-Agent": WIKTAPI_USER_AGENT,
} as const;

/**
 * The word route omits `lang_code`. `/definitions` lists it in the same order.
 * A failure here leaves the word entries unlabeled. The caller does not cache that.
 */
async function fetchDefinitionList(
  word: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<unknown | null> {
  if (timeoutMs <= 0) return null;

  try {
    await acquireWiktapiSlot();
    const url = new URL(
      `${wiktapiBaseUrl()}/v1/${EDITION}/word/${encodeURIComponent(word)}/definitions`,
    );
    const upstream = await fetchWithDeadline(
      url,
      {
        redirect: "error",
        headers: JSON_HEADERS,
        cache: "no-store",
      },
      timeoutMs,
      fetchImpl,
    );
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return null;
    }
    return await readCappedJson(upstream, WIKTAPI_MAX_BODY_BYTES);
  } catch {
    return null;
  }
}

/**
 * Fetch a trimmed word entry. Pass `lang: null` to omit the Wiktapi
 * language filter (entries for every language that has this spelling).
 * Any then also requests `/definitions` and copies each entry's language.
 */
export async function fetchTrimmedWord(
  word: string,
  lang: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<TrimmedWordResponse> {
  const startedAt = Date.now();
  await acquireWiktapiSlot();

  const url = new URL(
    `${wiktapiBaseUrl()}/v1/${EDITION}/word/${encodeURIComponent(word)}`,
  );
  if (lang) url.searchParams.set("lang", lang);

  let upstream: Response;
  try {
    upstream = await fetchWithDeadline(
      url,
      {
        redirect: "error",
        headers: JSON_HEADERS,
        cache: "no-store",
      },
      LOOKUP_FETCH_TIMEOUT_MS,
      fetchImpl,
    );
  } catch (error) {
    if (error instanceof WiktapiError) throw error;
    if (isTimeoutError(error)) {
      throw new WiktapiError("Timed out waiting for Wiktapi", 504);
    }
    throw new WiktapiError("Failed to reach Wiktapi", 502);
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel();
    throw new WiktapiError("Failed to reach Wiktapi", 502);
  }

  if (upstream.status === 404) {
    return { word, edition: EDITION, entries: [] };
  }

  if (upstream.status === 429) {
    throw new WiktapiError("Wiktapi rate limit exceeded", 429);
  }

  if (!upstream.ok) {
    throw new WiktapiError(
      `Wiktapi returned ${upstream.status}`,
      upstream.status >= 500 ? 502 : upstream.status,
    );
  }

  const raw = await readCappedJson(upstream, WIKTAPI_MAX_BODY_BYTES);
  if (lang === null && wordEntriesNeedLanguage(raw)) {
    const left = LOOKUP_FETCH_TIMEOUT_MS - (Date.now() - startedAt);
    const definitions = await fetchDefinitionList(word, left, fetchImpl);
    if (definitions) stampEntryLanguages(raw, definitions);
  }
  const trimmed = trimWordResponse(raw, lang);
  if (!trimmed) {
    throw new WiktapiError("Unexpected Wiktapi response shape", 502);
  }

  return trimmed;
}
