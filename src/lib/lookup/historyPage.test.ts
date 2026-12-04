import { describe, expect, it } from "vitest";
import { lookupPageFromNewest } from "./historyPage";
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
