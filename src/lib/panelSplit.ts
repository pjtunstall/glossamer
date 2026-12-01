/** Panel share between definitions and reader (compact height / wide width). */

export const COMPACT_SPLIT_STORAGE_KEY = "glossamer.compactPanelSplit";
export const WIDE_SPLIT_STORAGE_KEY = "glossamer.widePanelSplit";

/** Matches the compact @media in globals.css. */
export const COMPACT_LAYOUT_MQ =
  "(orientation: portrait), (max-width: 36rem)";

/** Compact default matches the previous CSS `3fr` / `2fr` rows (reader on top). */
export const DEFAULT_COMPACT_READER_SHARE = 0.6;

/** Wide default matches the previous CSS `2fr` / `3fr` columns (defs on left). */
export const DEFAULT_WIDE_DEFS_SHARE = 0.4;

/**
 * Definitions column while the text form is open in the compact layout.
 * 13rem fits names such as "Ancient Greek" with their codes in the UI font,
 * including the panel padding. Keep in sync with the `--panels-form-defs`
 * fallback in globals.css.
 */
export const DEFAULT_FORM_ASIDE_DEFS_REM = 13;

/** Narrowest the form-aside column can be dragged. Still fits "Portuguese". */
export const MIN_FORM_ASIDE_DEFS_REM = 8.5;

/** Reader column keeps at least this much while that column is dragged. */
export const MIN_FORM_ASIDE_READER_REM = 7.5;

export const MIN_PANEL_SHARE = 0.2;
export const MAX_PANEL_SHARE = 0.8;

export function clampPanelShare(share: number, fallback: number): number {
  if (!Number.isFinite(share)) return fallback;
  return Math.min(MAX_PANEL_SHARE, Math.max(MIN_PANEL_SHARE, share));
}

export function clampReaderShare(share: number): number {
  return clampPanelShare(share, DEFAULT_COMPACT_READER_SHARE);
}

export function clampDefsShare(share: number): number {
  return clampPanelShare(share, DEFAULT_WIDE_DEFS_SHARE);
}

/** Convert a pointer position along one axis into a leading-panel share (0–1). */
export function shareFromPointer(
  clientPos: number,
  rangeStart: number,
  rangeSize: number,
  splitterSize: number,
  fallback: number,
): number {
  if (rangeSize <= 0) return fallback;
  const usable = Math.max(1, rangeSize - splitterSize);
  return clampPanelShare((clientPos - rangeStart) / usable, fallback);
}

/** Convert a pointer Y into a compact-layout reader height share. */
export function readerShareFromPointer(
  clientY: number,
  panelsTop: number,
  panelsHeight: number,
  splitterHeight: number,
): number {
  return shareFromPointer(
    clientY,
    panelsTop,
    panelsHeight,
    splitterHeight,
    DEFAULT_COMPACT_READER_SHARE,
  );
}

/** Clamp a form-aside definitions width to the column's min and the room left for the reader. */
export function clampFormAsideDefsPx(
  widthPx: number,
  panelsWidth: number,
  splitterWidth: number,
  rootFontPx: number,
): number {
  const font = rootFontPx > 0 && Number.isFinite(rootFontPx) ? rootFontPx : 16;
  const min = MIN_FORM_ASIDE_DEFS_REM * font;
  const readerMin = MIN_FORM_ASIDE_READER_REM * font;
  const max = Math.max(min, panelsWidth - splitterWidth - readerMin);
  const raw = Number.isFinite(widthPx)
    ? widthPx
    : DEFAULT_FORM_ASIDE_DEFS_REM * font;
  return Math.min(max, Math.max(min, raw));
}

/** Convert a pointer X into a form-aside definitions width, in CSS pixels. */
export function formAsideDefsPxFromPointer(
  clientX: number,
  panelsLeft: number,
  panelsWidth: number,
  splitterWidth: number,
  rootFontPx: number,
): number {
  return clampFormAsideDefsPx(
    clientX - panelsLeft,
    panelsWidth,
    splitterWidth,
    rootFontPx,
  );
}

/** Convert a pointer X into a wide-layout definitions width share. */
export function defsShareFromPointer(
  clientX: number,
  panelsLeft: number,
  panelsWidth: number,
  splitterWidth: number,
): number {
  return shareFromPointer(
    clientX,
    panelsLeft,
    panelsWidth,
    splitterWidth,
    DEFAULT_WIDE_DEFS_SHARE,
  );
}

function readStoredShare(key: string, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    return clampPanelShare(Number(raw), fallback);
  } catch {
    return fallback;
  }
}

function writeStoredShare(key: string, share: number, fallback: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      key,
      String(clampPanelShare(share, fallback)),
    );
  } catch {
    // Quota / private mode — ignore; the in-session value still works.
  }
}

export function readStoredReaderShare(): number {
  return readStoredShare(COMPACT_SPLIT_STORAGE_KEY, DEFAULT_COMPACT_READER_SHARE);
}

export function writeStoredReaderShare(share: number): void {
  writeStoredShare(
    COMPACT_SPLIT_STORAGE_KEY,
    share,
    DEFAULT_COMPACT_READER_SHARE,
  );
}

export function readStoredDefsShare(): number {
  return readStoredShare(WIDE_SPLIT_STORAGE_KEY, DEFAULT_WIDE_DEFS_SHARE);
}

export function writeStoredDefsShare(share: number): void {
  writeStoredShare(WIDE_SPLIT_STORAGE_KEY, share, DEFAULT_WIDE_DEFS_SHARE);
}
