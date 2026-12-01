import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMPACT_READER_SHARE,
  DEFAULT_FORM_ASIDE_DEFS_REM,
  DEFAULT_WIDE_DEFS_SHARE,
  MAX_PANEL_SHARE,
  MIN_FORM_ASIDE_DEFS_REM,
  MIN_FORM_ASIDE_READER_REM,
  MIN_PANEL_SHARE,
  clampDefsShare,
  clampFormAsideDefsPx,
  clampReaderShare,
  defsShareFromPointer,
  formAsideDefsPxFromPointer,
  readerShareFromPointer,
} from "./panelSplit";

describe("clampReaderShare", () => {
  it("keeps values inside the allowed band", () => {
    expect(clampReaderShare(0.5)).toBe(0.5);
    expect(clampReaderShare(0)).toBe(MIN_PANEL_SHARE);
    expect(clampReaderShare(1)).toBe(MAX_PANEL_SHARE);
  });

  it("falls back for non-finite input", () => {
    expect(clampReaderShare(Number.NaN)).toBe(DEFAULT_COMPACT_READER_SHARE);
    expect(clampReaderShare(Number.POSITIVE_INFINITY)).toBe(
      DEFAULT_COMPACT_READER_SHARE,
    );
  });
});

describe("clampDefsShare", () => {
  it("falls back to the wide default", () => {
    expect(clampDefsShare(Number.NaN)).toBe(DEFAULT_WIDE_DEFS_SHARE);
    expect(clampDefsShare(0.35)).toBe(0.35);
  });
});

describe("readerShareFromPointer", () => {
  it("maps the top of the usable area to the minimum share", () => {
    expect(readerShareFromPointer(100, 100, 410, 10)).toBe(MIN_PANEL_SHARE);
  });

  it("maps the bottom of the usable area to the maximum share", () => {
    expect(readerShareFromPointer(500, 100, 410, 10)).toBe(MAX_PANEL_SHARE);
  });

  it("maps the midpoint to about half", () => {
    expect(readerShareFromPointer(300, 100, 410, 10)).toBeCloseTo(0.5, 5);
  });
});

describe("clampFormAsideDefsPx", () => {
  const font = 16;
  const min = MIN_FORM_ASIDE_DEFS_REM * font;
  const panels = 390;
  const splitter = 12;

  it("keeps the default width when it fits", () => {
    expect(clampFormAsideDefsPx(13 * font, panels, splitter, font)).toBe(
      DEFAULT_FORM_ASIDE_DEFS_REM * font,
    );
  });

  it("does not shrink below the minimum", () => {
    expect(clampFormAsideDefsPx(0, panels, splitter, font)).toBe(min);
  });

  it("leaves the reader its minimum", () => {
    const max = panels - splitter - MIN_FORM_ASIDE_READER_REM * font;
    expect(clampFormAsideDefsPx(800, panels, splitter, font)).toBe(max);
  });

  it("falls back to the default for non-finite input", () => {
    expect(clampFormAsideDefsPx(Number.NaN, panels, splitter, font)).toBe(
      DEFAULT_FORM_ASIDE_DEFS_REM * font,
    );
  });
});

describe("formAsideDefsPxFromPointer", () => {
  it("maps the pointer to a width from the left edge", () => {
    expect(formAsideDefsPxFromPointer(240, 40, 390, 12, 16)).toBe(200);
  });
});

describe("defsShareFromPointer", () => {
  it("maps the left of the usable area to the minimum share", () => {
    expect(defsShareFromPointer(100, 100, 410, 10)).toBe(MIN_PANEL_SHARE);
  });

  it("maps the right of the usable area to the maximum share", () => {
    expect(defsShareFromPointer(500, 100, 410, 10)).toBe(MAX_PANEL_SHARE);
  });

  it("maps the midpoint to about half", () => {
    expect(defsShareFromPointer(300, 100, 410, 10)).toBeCloseTo(0.5, 5);
  });
});
