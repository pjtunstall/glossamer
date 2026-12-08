export const LIBRARY_EVENT = "library.changed" as const;

export type LibraryScope = "texts" | "lookups" | "preferences" | "library";

export type LibraryChanged = {
  scope: LibraryScope;
  language?: string;
};

export type LibraryReload = {
  texts: boolean;
  lookups: boolean;
  preferences: boolean;
};

export const PASSAGE_CHANGED =
  "This passage was changed on another device.";

const SCOPES: readonly LibraryScope[] = [
  "texts",
  "lookups",
  "preferences",
  "library",
];

export function userChannel(userId: string): string {
  return `user:${userId}`;
}

/** The browser may listen only to the signed-in user's own channel. */
export function allowsUserChannel(
  userId: string | null,
  channels: readonly string[],
): boolean {
  if (!userId || channels.length === 0) return false;
  const expected = userChannel(userId);
  return channels.every((channel) => channel === expected);
}

export function isLibraryChanged(value: unknown): value is LibraryChanged {
  if (!value || typeof value !== "object") return false;
  const scope = (value as { scope?: unknown }).scope;
  if (typeof scope !== "string" || !SCOPES.includes(scope as LibraryScope)) {
    return false;
  }
  const language = (value as { language?: unknown }).language;
  return language === undefined || typeof language === "string";
}

/**
 * Which lists a received event should reload.
 * A text or library event also reloads the open text's history, matching
 * the same-browser BroadcastChannel reload.
 */
export function reloadForLibraryEvent(
  event: LibraryChanged,
  openLanguage: string | null,
): LibraryReload {
  if (event.scope === "lookups") {
    return {
      texts: false,
      lookups: event.language != null && event.language === openLanguage,
      preferences: false,
    };
  }
  if (event.scope === "preferences") {
    return { texts: false, lookups: false, preferences: true };
  }
  if (event.scope === "library") {
    return { texts: true, lookups: true, preferences: true };
  }
  return { texts: true, lookups: true, preferences: false };
}

/** Millisecond `updated_at` from a text write. Null when the field is unusable. */
export function readUpdatedAtMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

/** True when the stored timestamp is the millisecond the client edited from. */
export function updatedAtMatches(stored: Date, expectedMs: number): boolean {
  return stored.toTemporalInstant().epochMilliseconds === expectedMs;
}
