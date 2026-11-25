import { EDITION, LOOKUP_FETCH_TIMEOUT_MS, WIKTAPI_MAX_BODY_BYTES } from "@/lib/config";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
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

/**
 * Fetch a trimmed word entry. Pass `lang: null` to omit the Wiktapi
 * language filter (entries for every language that has this spelling).
 */
export async function fetchTrimmedWord(
  word: string,
  lang: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<TrimmedWordResponse> {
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
        headers: {
          Accept: "application/json",
          "User-Agent": WIKTAPI_USER_AGENT,
        },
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
  const trimmed = trimWordResponse(raw, lang);
  if (!trimmed) {
    throw new WiktapiError("Unexpected Wiktapi response shape", 502);
  }

  return trimmed;
}
