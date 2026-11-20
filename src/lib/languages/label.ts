import { LANGUAGE_LABEL_OVERRIDES } from "./overrides";

const displayNames =
  typeof Intl !== "undefined" && "DisplayNames" in Intl
    ? new Intl.DisplayNames(["en"], { type: "language" })
    : null;

/** True when the string is usable as a Latin-script language name. */
export function isUsableLatinLabel(value: string): boolean {
  if (!value || value.startsWith(":")) return false;
  if (!/[A-Za-z\u00C0-\u024F]/.test(value)) return false;
  return /^[\x00-\x7F\u00C0-\u024F\u1E00-\u1EFF\s'\-.()/,0-9]+$/.test(value);
}

export function labelLanguage(
  code: string,
  wiktapiLang?: string | null,
): string {
  const override = LANGUAGE_LABEL_OVERRIDES[code];
  if (override) return override;

  if (displayNames) {
    try {
      const name = displayNames.of(code);
      if (name && name !== code) return name;
    } catch {
      // Invalid or unknown BCP-47 tag.
    }
  }

  if (wiktapiLang && isUsableLatinLabel(wiktapiLang)) {
    return wiktapiLang;
  }

  return code;
}
