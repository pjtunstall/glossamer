import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
} from "@/lib/languages/types";

const STORAGE_KEY = "glossamer.preferences";

export type Preferences = {
  /** Last-used text language code (including Any `?`). */
  language: string;
  languageLabel: string;
  highlighting: boolean;
};

const DEFAULTS: Preferences = {
  language: ANY_LANGUAGE_CODE,
  languageLabel: ANY_LANGUAGE_LABEL,
  highlighting: true,
};

export function readPreferences(): Preferences {
  if (typeof window === "undefined") return { ...DEFAULTS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return {
      language:
        typeof parsed.language === "string"
          ? parsed.language
          : DEFAULTS.language,
      languageLabel:
        typeof parsed.languageLabel === "string"
          ? parsed.languageLabel
          : DEFAULTS.languageLabel,
      highlighting:
        typeof parsed.highlighting === "boolean"
          ? parsed.highlighting
          : DEFAULTS.highlighting,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writePreferences(prefs: Preferences): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}

export function updatePreferences(
  patch: Partial<Preferences>,
): Preferences {
  const next = { ...readPreferences(), ...patch };
  writePreferences(next);
  return next;
}
