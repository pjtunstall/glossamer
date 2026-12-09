import { describe, expect, it } from "vitest";
import { lookupPageFromNewest, newestHistoryMatches } from "./historyPage";
import type { LookupItem } from "@/lib/store/types";

function row(id: string, lookedUpAt: number): LookupItem {
  return {
    id,
    language: "la",
    edition: "en",
    surface: id,
    sentence: "",
    lemma: id,
    status: "found",
    looked_up_at: lookedUpAt,
  };
}

describe("lookupPageFromNewest", () => {
  const newestFirst = [
    row("c", 3000),
    row("b", 2000),
    row("a", 2000),
    row("z", 1000),
  ];

  it("keeps a short page and has no further cursor", () => {
    expect(lookupPageFromNewest(newestFirst, 10)).toEqual({
      lookups: newestFirst,
      next: null,
    });
  });

  it("uses the last visible row as the cursor when another row remains", () => {
    expect(lookupPageFromNewest(newestFirst, 3)).toEqual({
      lookups: newestFirst.slice(0, 3),
      next: { looked_up_at: 2000, id: "a" },
    });
  });

  it("returns an empty page when there are no rows", () => {
    expect(lookupPageFromNewest([], 40)).toEqual({ lookups: [], next: null });
  });
});

describe("newestHistoryMatches", () => {
  const first = [row("c", 3000), row("b", 2000)];

  it("matches the same rows when no older page exists", () => {
    expect(newestHistoryMatches(first, { lookups: first, next: null })).toBe(
      true,
    );
  });

  it("matches an empty list", () => {
    expect(newestHistoryMatches([], { lookups: [], next: null })).toBe(true);
  });

  it("keeps older pages when the newest page is unchanged", () => {
    const shown = [...first, row("a", 1000)];
    expect(
      newestHistoryMatches(shown, {
        lookups: first,
        next: { looked_up_at: 2000, id: "b" },
      }),
    ).toBe(true);
  });

  it("rejects a short final page when the list still has older rows", () => {
    const shown = [...first, row("a", 1000)];
    expect(newestHistoryMatches(shown, { lookups: first, next: null })).toBe(
      false,
    );
  });

  it("rejects a new row, a lemma change, or a miss that is now found", () => {
    const page = { lookups: first, next: null };
    expect(newestHistoryMatches([row("d", 4000), ...first], page)).toBe(false);
    const relabeled = [{ ...first[0]!, lemma: "other" }, first[1]!];
    expect(newestHistoryMatches(relabeled, page)).toBe(false);
    const promoted = [{ ...first[0]!, status: "not_found" as const }, first[1]!];
    expect(newestHistoryMatches(promoted, page)).toBe(false);
  });
});
