import { describe, expect, it } from "vitest";
import { MAX_TITLE_CHARS } from "@/lib/config";
import { charLength } from "@/lib/charLength";
import { allocateUniqueTitle, normalizeTitle } from "./titles";

describe("normalizeTitle", () => {
  it("turns a blank title into Untitled plus the language label", () => {
    expect(normalizeTitle("  ", "Latin")).toBe("Untitled Latin");
    expect(normalizeTitle("", "")).toBe("Untitled text");
  });

  it("trims and truncates to the title cap", () => {
    expect(charLength(normalizeTitle(`  ${"a".repeat(80)}  `, "Latin"))).toBe(
      MAX_TITLE_CHARS,
    );
  });
});

describe("allocateUniqueTitle", () => {
  it("keeps the first title and adds a serial suffix on collision", () => {
    const taken = new Set<string>();
    expect(allocateUniqueTitle("Note", taken, "Latin")).toBe("Note");
    expect(allocateUniqueTitle("Note", taken, "Latin")).toBe("Note 2");
    expect(allocateUniqueTitle(" Note ", taken, "Latin")).toBe("Note 3");
    expect(taken.has("Note 3")).toBe(true);
  });

  it("shortens the base so the serial suffix still fits in the title cap", () => {
    const base = "a".repeat(MAX_TITLE_CHARS);
    const taken = new Set<string>([base]);
    const next = allocateUniqueTitle(base, taken, "Latin");
    expect(next).toBe(`${"a".repeat(MAX_TITLE_CHARS - 2)} 2`);
    expect(charLength(next)).toBeLessThanOrEqual(MAX_TITLE_CHARS);
  });
});
