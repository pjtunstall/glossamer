import { describe, expect, it } from "vitest";
import {
  HOME_HREF,
  parseReaderPath,
  passageHref,
  readerUrlFix,
} from "./readerPath";

const id = "text_1";
const other = "text_2";

describe("parseReaderPath", () => {
  it("reads the home, info, and legal addresses", () => {
    expect(parseReaderPath("/")).toEqual({ kind: "home" });
    expect(parseReaderPath("/info")).toEqual({ kind: "info" });
    expect(parseReaderPath("/legal")).toEqual({ kind: "legal" });
    expect(parseReaderPath("/info/")).toEqual({ kind: "info" });
  });

  it("reads a passage page", () => {
    expect(parseReaderPath("/t/text_1/3")).toEqual({
      kind: "passage",
      id: "text_1",
      page: 3,
    });
    expect(parseReaderPath(`/t/${encodeURIComponent(id)}/1/`)).toEqual({
      kind: "passage",
      id,
      page: 1,
    });
  });

  it("rejects a page number that is not canonical", () => {
    expect(parseReaderPath("/t/text_1/0")).toEqual({
      kind: "passage",
      id: "text_1",
      page: 0,
    });
    expect(parseReaderPath("/t/text_1/01")).toEqual({
      kind: "passage",
      id: "text_1",
      page: 0,
    });
    expect(parseReaderPath("/t/text_1/nope")).toEqual({
      kind: "passage",
      id: "text_1",
      page: 0,
    });
  });

  it("rejects an id the library would refuse", () => {
    expect(parseReaderPath("/t/has space/1")).toEqual({ kind: "invalid" });
    expect(parseReaderPath("/t//1")).toEqual({ kind: "home" });
  });
});

describe("passageHref", () => {
  it("builds a 1-based passage address", () => {
    expect(passageHref(id, 2)).toBe("/t/text_1/2");
  });
});

describe("readerUrlFix", () => {
  const base = {
    showForm: false,
    textIds: [other, id],
    activeId: id,
    activePage: 2,
    activePageCount: 4,
    routePageCount: 4,
  };

  it("leaves info and legal in place", () => {
    expect(readerUrlFix({ ...base, route: { kind: "info" } })).toBeNull();
    expect(readerUrlFix({ ...base, route: { kind: "legal" } })).toBeNull();
  });

  it("leaves a passage page that exists", () => {
    expect(
      readerUrlFix({
        ...base,
        route: { kind: "passage", id, page: 2 },
      }),
    ).toBeNull();
  });

  it("clamps a page past the end", () => {
    expect(
      readerUrlFix({
        ...base,
        route: { kind: "passage", id, page: 9 },
        routePageCount: 4,
      }),
    ).toBe("/t/text_1/4");
  });

  it("sends a missing passage home while the form is open", () => {
    expect(
      readerUrlFix({
        ...base,
        showForm: true,
        route: { kind: "passage", id: "gone", page: 1 },
        routePageCount: 0,
      }),
    ).toBe(HOME_HREF);
  });

  it("sends a missing passage to the open text", () => {
    expect(
      readerUrlFix({
        ...base,
        route: { kind: "passage", id: "gone", page: 2 },
        routePageCount: 0,
      }),
    ).toBe("/t/text_1/1");
  });

  it("replaces home with the open passage once the form is closed", () => {
    expect(readerUrlFix({ ...base, route: { kind: "home" } })).toBe(
      "/t/text_1/2",
    );
  });

  it("keeps home while the form is open or the library is empty", () => {
    expect(
      readerUrlFix({ ...base, showForm: true, route: { kind: "home" } }),
    ).toBeNull();
    expect(
      readerUrlFix({
        ...base,
        textIds: [],
        activeId: null,
        route: { kind: "home" },
      }),
    ).toBeNull();
  });
});
