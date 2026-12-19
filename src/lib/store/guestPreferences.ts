import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
} from "@/lib/languages/types";
import {
  PALETTE_STORAGE_KEY,
  PREFERENCES_ACTIVE_KEY,
  normalizePalette,
  type PaletteId,
} from "@/lib/palette";
import type { UserPreferences } from "./types";

const ACTIVE_KEY = PREFERENCES_ACTIVE_KEY;
const GUEST_KEY = "glossamer.preferences.guest";

export function defaultUserPreferences(): UserPreferences {
  return {
    language: ANY_LANGUAGE_CODE,
    languageLabel: ANY_LANGUAGE_LABEL,
    highlighting: true,
    palette: "sand",
  };
}

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseUserPreferences(raw: string | null): UserPreferences | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const defaults = defaultUserPreferences();
    return {
      language:
        typeof parsed.language === "string" && parsed.language
          ? parsed.language
          : defaults.language,
      languageLabel:
        typeof parsed.languageLabel === "string" && parsed.languageLabel
          ? parsed.languageLabel
          : defaults.languageLabel,
      highlighting:
        typeof parsed.highlighting === "boolean"
          ? parsed.highlighting
          : defaults.highlighting,
      palette: normalizePalette(parsed.palette),
    };
  } catch {
    return null;
  }
}

/**
 * Read guest preferences from `localStorage`.
 * Falls back to the legacy active key (`glossamer.preferences`) on first read
 * after upgrade so existing guests keep their settings.
 *
 * Legacy support: the fallback is for a browser that still has earlier guest
 * settings. A reader of the current app can skip that fallback.
 */
export function readGuestPreferences(
  storage: Storage | null = defaultStorage(),
): UserPreferences {
  if (!storage) return defaultUserPreferences();
  return (
    parseUserPreferences(storage.getItem(GUEST_KEY)) ??
    parseUserPreferences(storage.getItem(ACTIVE_KEY)) ??
    defaultUserPreferences()
  );
}

/**
 * Update guest preferences in `localStorage` and mirror into the boot palette
 * key (`glossamer.preferences`) so reloads paint the right palette immediately.
 */
export function writeGuestPreferences(
  patch: Partial<UserPreferences>,
  storage: Storage | null = defaultStorage(),
): UserPreferences {
  const current = readGuestPreferences(storage);
  const next: UserPreferences = {
    language: patch.language ?? current.language,
    languageLabel: patch.languageLabel ?? current.languageLabel,
    highlighting: patch.highlighting ?? current.highlighting,
    palette:
      patch.palette !== undefined
        ? normalizePalette(patch.palette)
        : current.palette,
  };
  if (storage) {
    const serialized = JSON.stringify(next);
    storage.setItem(GUEST_KEY, serialized);
    storage.setItem(ACTIVE_KEY, serialized);
  }
  return next;
}

/**
 * Reset guest preferences to defaults.
 */
export function resetGuestPreferences(
  storage: Storage | null = defaultStorage(),
): UserPreferences {
  const defaults = defaultUserPreferences();
  if (storage) {
    const serialized = JSON.stringify(defaults);
    storage.setItem(GUEST_KEY, serialized);
    storage.setItem(ACTIVE_KEY, serialized);
  }
  return defaults;
}

/**
 * Mirror the active user's preferences into `glossamer.preferences` so
 * `PALETTE_BOOT_SCRIPT` applies the right palette before hydration without
 * touching `glossamer.preferences.guest`.
 */
export function cacheBootPreferences(
  prefs: UserPreferences,
  storage: Storage | null = defaultStorage(),
): void {
  if (!storage) return;
  storage.setItem(ACTIVE_KEY, JSON.stringify(prefs));
}

/**
 * Fold a choice from the retired `glossamer.palette` key or legacy `"rose"`
 * value into guest preferences and remove the retired key.
 *
 * Legacy support: this reads earlier palette storage. A reader of the current
 * app can skip this function.
 */
export function adoptLegacyGuestPalette(
  storage: Storage | null = defaultStorage(),
): PaletteId {
  const current = readGuestPreferences(storage);
  if (!storage) return current.palette;

  const legacy = storage.getItem(PALETTE_STORAGE_KEY);
  storage.removeItem(PALETTE_STORAGE_KEY);

  let rawPalette: unknown;
  let hasField = false;
  try {
    const raw = storage.getItem(GUEST_KEY) ?? storage.getItem(ACTIVE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed) && "palette" in parsed) {
        hasField = true;
        rawPalette = parsed.palette;
      }
    }
  } catch {
    hasField = false;
  }

  if (hasField && rawPalette === "rose") {
    return writeGuestPreferences({ palette: "ash" }, storage).palette;
  }
  if (!hasField && (legacy === "ash" || legacy === "rose")) {
    return writeGuestPreferences({ palette: "ash" }, storage).palette;
  }
  return current.palette;
}
