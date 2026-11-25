import { LOOKUP_FETCH_TIMEOUT_MS } from "@/lib/config";
import { labelLanguage } from "@/lib/languages/label";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
import type { LanguageOption } from "@/lib/languages/types";
import { acquireWiktapiSlot } from "./rateLimit";
import {
  WIKTAPI_USER_AGENT,
  WiktapiError,
  wiktapiBaseUrl,
} from "./shared";

const CODE_PATTERN = /^[a-z]{2,8}(-[a-z0-9]+)*$/i;
const SKIP_CODES = new Set(["unknown", "mul", "mult", "inter", "conv"]);

type RawLanguage = {
  lang_code?: unknown;
  lang?: unknown;
  entry_count?: unknown;
};

function isPlausibleCode(code: string): boolean {
  if (!CODE_PATTERN.test(code)) return false;
  if (SKIP_CODES.has(code)) return false;
  // Reject Cyrillic or other non-Latin codes from bad dump rows.
  return /^[a-z0-9-]+$/i.test(code);
}

export async function fetchLanguageOptions(): Promise<LanguageOption[]> {
  await acquireWiktapiSlot();

  const url = `${wiktapiBaseUrl()}/v1/languages`;

  let upstream: Response;
  try {
    upstream = await fetchWithDeadline(
      url,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": WIKTAPI_USER_AGENT,
        },
        next: { revalidate: 86_400 },
      },
      LOOKUP_FETCH_TIMEOUT_MS,
    );
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new WiktapiError("Timed out waiting for Wiktapi", 504);
    }
    throw new WiktapiError("Failed to reach Wiktapi", 502);
  }

  if (!upstream.ok) {
    throw new WiktapiError(
      `Wiktapi returned ${upstream.status}`,
      upstream.status >= 500 ? 502 : upstream.status,
    );
  }

  const raw: unknown = await upstream.json();
  if (
    raw === null ||
    typeof raw !== "object" ||
    !Array.isArray((raw as { languages?: unknown }).languages)
  ) {
    throw new WiktapiError("Unexpected Wiktapi languages response", 502);
  }

  const options: LanguageOption[] = [];

  for (const item of (raw as { languages: RawLanguage[] }).languages) {
    if (typeof item.lang_code !== "string") continue;
    if (!isPlausibleCode(item.lang_code)) continue;
    if (typeof item.entry_count !== "number" || item.entry_count < 1) continue;

    const wiktapiLang = typeof item.lang === "string" ? item.lang : null;
    options.push({
      code: item.lang_code,
      label: labelLanguage(item.lang_code, wiktapiLang),
      entryCount: item.entry_count,
    });
  }

  // Upstream is frequency-sorted; keep that order after filtering.
  return options;
}
