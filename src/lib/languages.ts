/** Stub list until we fetch GET /v1/languages from Wiktapi. */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "de", name: "German" },
  { code: "fr", name: "French" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "nl", name: "Dutch" },
  { code: "la", name: "Latin" },
  { code: "ang", name: "Old English" },
  { code: "grc", name: "Ancient Greek" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["code"];
