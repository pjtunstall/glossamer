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
import type {
  LocalPreferences,
  PreferenceValues,
} from "@/lib/preferences/reconcile";

const ACTIVE_KEY = PREFERENCES_ACTIVE_KEY;
const GUEST_KEY = "glossamer.preferences.guest";

export type { LocalPreferences, PreferenceValues };

export function defaultPreferences(): LocalPreferences {
  return {
    language: ANY_LANGUAGE_CODE,
    languageLabel: ANY_LANGUAGE_LABEL,
    highlighting: true,
    palette: "sand",
    updatedAt: null,
    dirty: false,
    ownerId: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function ownerStorageKey(ownerId: string | null): string {
  if (ownerId === null) return GUEST_KEY;
  return `glossamer.preferences.user.${encodeURIComponent(ownerId)}`;
}

function parsePreferences(raw: string | null): LocalPreferences | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const defaults = defaultPreferences();
    const ownerId =
      parsed.ownerId === null || typeof parsed.ownerId === "string"
        ? parsed.ownerId
        : undefined;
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
      palette: normalizePalette(parsed.palette),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      dirty: parsed.dirty === true,
      ...(ownerId === undefined ? {} : { ownerId }),
    };
  } catch {
    return null;
  }
}

export function readPreferences(): LocalPreferences {
  const defaults = defaultPreferences();
  const store = browserStorage();
  if (!store) return defaults;
  return parsePreferences(store.getItem(ACTIVE_KEY)) ?? defaults;
}

export function writePreferenceRecord(record: LocalPreferences): void {
  const store = browserStorage();
  if (!store) return;
  store.setItem(ACTIVE_KEY, JSON.stringify(record));
}

function writeOwnerRecord(record: LocalPreferences): void {
  const store = browserStorage();
  if (!store) return;
  const ownerId = record.ownerId ?? null;
  store.setItem(ownerStorageKey(ownerId), JSON.stringify({ ...record, ownerId }));
}

/**
 * A new guest record keeps the account language and drops the dirty flag.
 * A new account record starts at the defaults, so a guest edit is not copied
 * and a clean pull can take the server row.
 */
function freshRecord(userId: string | null, visible: LocalPreferences): LocalPreferences {
  if (userId === null) {
    return {
      language: visible.language,
      languageLabel: visible.languageLabel,
      highlighting: visible.highlighting,
      palette: visible.palette,
      updatedAt: null,
      dirty: false,
      ownerId: null,
    };
  }
  return { ...defaultPreferences(), ownerId: userId };
}

/**
 * Make `userId` (null for the guest) the owner of the active record.
 * The previous owner's record, including a dirty guest edit, is stored under
 * that owner and is not the record a later sync will push.
 * A missing active key does not overwrite a saved owner.
 */
export function activatePreferenceOwner(userId: string | null): LocalPreferences {
  const store = browserStorage();
  const active = store ? parsePreferences(store.getItem(ACTIVE_KEY)) : null;
  if (active?.ownerId === userId) return active;

  if (!store) {
    return { ...(active ?? defaultPreferences()), ownerId: userId };
  }

  if (active) {
    const previousOwner = active.ownerId === undefined ? null : active.ownerId;
    writeOwnerRecord({ ...active, ownerId: previousOwner });
  }

  const saved = parsePreferences(store.getItem(ownerStorageKey(userId)));
  if (!active && !saved && userId === null) return defaultPreferences();
  const next = saved ?? freshRecord(userId, active ?? defaultPreferences());
  writePreferenceRecord(next);
  return next;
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
    palette: patch.palette ?? current.palette,
    updatedAt: current.updatedAt,
    dirty: true,
    ...(current.ownerId === undefined ? {} : { ownerId: current.ownerId }),
  };
  writePreferenceRecord(next);
  return next;
}

/**
 * Fold a choice made before palettes were preferences into the active record.
 * An explicit palette on the record wins. Rose is saved as Ash.
 */
export function adoptLegacyPalette(): PaletteId {
  const current = readPreferences();
  const store = browserStorage();
  if (!store) return current.palette;

  const legacy = store.getItem(PALETTE_STORAGE_KEY);
  store.removeItem(PALETTE_STORAGE_KEY);

  let rawPalette: unknown;
  let hasField = false;
  try {
    const raw = store.getItem(ACTIVE_KEY);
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
    return editPreferences({ palette: "ash" }).palette;
  }
  if (!hasField && (legacy === "ash" || legacy === "rose")) {
    return editPreferences({ palette: "ash" }).palette;
  }
  return current.palette;
}

/** Defaults, clean, with no remembered server time. A later sync will not push them. */
export function resetPreferences(): LocalPreferences {
  const current = readPreferences();
  const next: LocalPreferences = {
    ...defaultPreferences(),
    ...(current.ownerId === undefined ? {} : { ownerId: current.ownerId }),
  };
  writePreferenceRecord(next);
  return next;
}
