/** Compact (portrait / narrow) reader∶definitions height share. */

export const PANEL_SPLIT_STORAGE_KEY = "glossamer.compactPanelSplit";

/** Default matches the previous CSS `3fr` / `2fr` rows. */
export const DEFAULT_READER_SHARE = 0.6;

export const MIN_READER_SHARE = 0.2;
export const MAX_READER_SHARE = 0.8;

export function clampReaderShare(share: number): number {
  if (!Number.isFinite(share)) return DEFAULT_READER_SHARE;
  return Math.min(MAX_READER_SHARE, Math.max(MIN_READER_SHARE, share));
}

/** Convert a pointer Y inside the panels box into a reader share (0–1). */
export function readerShareFromPointer(
  clientY: number,
  panelsTop: number,
  panelsHeight: number,
  splitterHeight: number,
): number {
  if (panelsHeight <= 0) return DEFAULT_READER_SHARE;
  const usable = Math.max(1, panelsHeight - splitterHeight);
  return clampReaderShare((clientY - panelsTop) / usable);
}

export function readStoredReaderShare(): number {
  if (typeof window === "undefined") return DEFAULT_READER_SHARE;
  try {
    const raw = window.localStorage.getItem(PANEL_SPLIT_STORAGE_KEY);
    if (raw == null) return DEFAULT_READER_SHARE;
    return clampReaderShare(Number(raw));
  } catch {
    return DEFAULT_READER_SHARE;
  }
}

export function writeStoredReaderShare(share: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      PANEL_SPLIT_STORAGE_KEY,
      String(clampReaderShare(share)),
    );
  } catch {
    // Quota / private mode — ignore; the in-session value still works.
  }
}
