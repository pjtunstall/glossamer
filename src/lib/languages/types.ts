export type LanguageOption = {
  code: string;
  label: string;
  entryCount: number;
};

/**
 * Sentinel language: look up the word in every language (omit Wiktapi `lang`).
 * Shown in the picker as "Any | ?".
 */
export const ANY_LANGUAGE_CODE = "?";
export const ANY_LANGUAGE_LABEL = "Any";

export const ANY_LANGUAGE: LanguageOption = {
  code: ANY_LANGUAGE_CODE,
  label: ANY_LANGUAGE_LABEL,
  entryCount: 0,
};

export function isAnyLanguage(code: string): boolean {
  return code === ANY_LANGUAGE_CODE;
}

/** Locale for Intl.Segmenter when the text language is unknown. */
export function segmenterLocale(languageCode: string): string {
  return isAnyLanguage(languageCode) ? "und" : languageCode;
}

/** Pinned at the top of an empty search for quick access (after Any). */
export const COMMON_LANGUAGE_CODES = [
  "en",
  "es",
  "fr",
  "de",
  "it",
  "pt",
  "la",
  "ang",
  "grc",
  "nl",
  "ru",
  "zh",
  "ja",
  "ar",
] as const;
