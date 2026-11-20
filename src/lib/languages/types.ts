export type LanguageOption = {
  code: string;
  label: string;
  entryCount: number;
};

/** Pinned at the top of an empty search for quick access. */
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
