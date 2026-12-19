/**
 * Retired key. New choices live on the preference record.
 * Legacy support: a browser that still has earlier data may still store this
 * key. A reader of the current app can skip it.
 */
export const PALETTE_STORAGE_KEY = "glossamer.palette";

/** Active preference record. Keep in sync with preferences.ts. */
export const PREFERENCES_ACTIVE_KEY = "glossamer.preferences";

export const PALETTES = [
  { id: "sand", label: "Sand" },
  { id: "ash", label: "Ash" },
] as const;

export type PaletteId = (typeof PALETTES)[number]["id"];

export function isPaletteId(value: string | null): value is PaletteId {
  return value === "sand" || value === "ash";
}

/**
 * Ash, including the earlier name Rose. Anything else is Sand.
 * Legacy support: `"rose"` is the earlier name for Ash. A reader of the
 * current app can skip that value.
 */
export function normalizePalette(value: unknown): PaletteId {
  return value === "ash" || value === "rose" ? "ash" : "sand";
}

/** Sand is the default, so it does not need a data attribute. */
export function applyPalette(id: PaletteId): void {
  const root = document.documentElement;
  if (id === "ash") root.dataset.palette = id;
  else delete root.dataset.palette;
}

/**
 * Runs before paint. A preference palette wins. The old key is only a
 * fallback until the client folds it into the preference record.
 * Legacy support: the old key and `"rose"` are for a browser that still has
 * earlier data. A reader of the current app can skip those two checks.
 */
export const PALETTE_BOOT_SCRIPT = `(function(){try{var p=null;var raw=localStorage.getItem(${JSON.stringify(PREFERENCES_ACTIVE_KEY)});if(raw){var o=JSON.parse(raw);if(o&&typeof o.palette==="string")p=o.palette;}if(p!=="ash"&&p!=="sand"&&p!=="rose")p=localStorage.getItem(${JSON.stringify(PALETTE_STORAGE_KEY)});if(p==="rose"||p==="ash")document.documentElement.dataset.palette="ash";else delete document.documentElement.dataset.palette;}catch(e){}})();`;
