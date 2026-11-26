import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMPACT_READER_SHARE,
  DEFAULT_WIDE_DEFS_SHARE,
  MAX_PANEL_SHARE,
  MIN_PANEL_SHARE,
  clampDefsShare,
  clampReaderShare,
  defsShareFromPointer,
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
