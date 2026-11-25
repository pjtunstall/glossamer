import { describe, expect, it } from "vitest";
import { MAX_LANGUAGE_CHARS, MAX_LEMMA_CHARS } from "@/lib/config";
import { defineQueryError } from "./defineQuery";

describe("defineQueryError", () => {
  it("rejects an empty or overlong word before a fetch, and an overlong language", () => {
    expect(defineQueryError("", "")).toMatch(/word/);
    expect(defineQueryError("a".repeat(MAX_LEMMA_CHARS + 1), "en")).toMatch(/too long/);
    expect(defineQueryError("cat", "e".repeat(MAX_LANGUAGE_CHARS + 1))).toMatch(
      /language/,
    );
    expect(defineQueryError("cat", "")).toBeNull();
    expect(defineQueryError("cat", "?")).toBeNull();
    expect(defineQueryError("a".repeat(MAX_LEMMA_CHARS), "en")).toBeNull();
  });
});
