import { EDITION } from "@/lib/config";
import { acquireWiktapiSlot } from "./rateLimit";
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
): Promise<TrimmedWordResponse> {
  await acquireWiktapiSlot();

  const url = new URL(
    `${wiktapiBaseUrl()}/v1/${EDITION}/word/${encodeURIComponent(word)}`,
  );
  if (lang) url.searchParams.set("lang", lang);

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": WIKTAPI_USER_AGENT,
      },
      // Dictionary entries change rarely; allow Next/CDN to reuse responses.
      next: { revalidate: 86_400 },
    });
  } catch {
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

  const raw: unknown = await upstream.json();
  const trimmed = trimWordResponse(raw, lang);
  if (!trimmed) {
    throw new WiktapiError("Unexpected Wiktapi response shape", 502);
  }

  return trimmed;
}
