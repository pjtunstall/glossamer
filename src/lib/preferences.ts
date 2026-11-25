import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
} from "@/lib/languages/types";
import type {
  LocalPreferences,
  PreferenceValues,
} from "@/lib/preferences/reconcile";

const STORAGE_KEY = "glossamer.preferences";

export type { LocalPreferences, PreferenceValues };

export function defaultPreferences(): LocalPreferences {
  return {
    language: ANY_LANGUAGE_CODE,
    languageLabel: ANY_LANGUAGE_LABEL,
    highlighting: true,
    updatedAt: null,
    dirty: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readPreferences(): LocalPreferences {
  const defaults = defaultPreferences();
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return defaults;
    return {
      language:
        typeof parsed.language === "string" ? parsed.language : defaults.language,
      languageLabel:
        typeof parsed.languageLabel === "string"
          ? parsed.languageLabel
          : defaults.languageLabel,
      highlighting:
        typeof parsed.highlighting === "boolean"
          ? parsed.highlighting
          : defaults.highlighting,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      dirty: parsed.dirty === true,
    };
  } catch {
    return defaults;
  }
}

export function writePreferenceRecord(record: LocalPreferences): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
}

/** A user edit. Keeps the server time this edit was based on and marks it dirty. */
export function editPreferences(
  patch: Partial<PreferenceValues>,
): LocalPreferences {
  const current = readPreferences();
  const next: LocalPreferences = {
    language: patch.language ?? current.language,
    languageLabel: patch.languageLabel ?? current.languageLabel,
    highlighting: patch.highlighting ?? current.highlighting,
    updatedAt: current.updatedAt,
    dirty: true,
  };
  writePreferenceRecord(next);
  return next;
}

/** Defaults, clean, with no remembered server time. A later sync will not push them. */
export function resetPreferences(): LocalPreferences {
  const next = defaultPreferences();
  writePreferenceRecord(next);
  return next;
}
