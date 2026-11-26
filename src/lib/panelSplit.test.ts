import { describe, expect, it } from "vitest";
import {
  DEFAULT_READER_SHARE,
  MAX_READER_SHARE,
  MIN_READER_SHARE,
  clampReaderShare,
  readerShareFromPointer,
} from "./panelSplit";

describe("clampReaderShare", () => {
  it("keeps values inside the allowed band", () => {
    expect(clampReaderShare(0.5)).toBe(0.5);
    expect(clampReaderShare(0)).toBe(MIN_READER_SHARE);
    expect(clampReaderShare(1)).toBe(MAX_READER_SHARE);
  });

  it("falls back for non-finite input", () => {
    expect(clampReaderShare(Number.NaN)).toBe(DEFAULT_READER_SHARE);
    expect(clampReaderShare(Number.POSITIVE_INFINITY)).toBe(
      DEFAULT_READER_SHARE,
    );
  });
});

describe("readerShareFromPointer", () => {
  it("maps the top of the usable area to the minimum share", () => {
    expect(readerShareFromPointer(100, 100, 410, 10)).toBe(MIN_READER_SHARE);
  });

  it("maps the bottom of the usable area to the maximum share", () => {
    expect(readerShareFromPointer(500, 100, 410, 10)).toBe(MAX_READER_SHARE);
  });

  it("maps the midpoint to about half", () => {
    expect(readerShareFromPointer(300, 100, 410, 10)).toBeCloseTo(0.5, 5);
  });
});
