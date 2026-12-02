import { describe, expect, it } from "vitest";
import { charLength } from "@/lib/charLength";
import { CONTEXT_MAX } from "@/lib/config";
import { contextSentenceForOffset } from "./contextSentence";

describe("contextSentenceForOffset", () => {
  it("keeps a non-BMP window on code-point boundaries", () => {
    // The click sits more than half a window from either end. The offset is a
    // UTF-16 index, two units per emoji, so a code-unit window would split one.
    const half = Math.floor(CONTEXT_MAX / 2);
    const click = half + 20;
    const text = "🙂".repeat(CONTEXT_MAX + 40);
    const sentence = contextSentenceForOffset(text, "en", click * 2, 2);
    expect(charLength(sentence)).toBe(CONTEXT_MAX);
    expect(sentence.startsWith("🙂")).toBe(true);
    expect(sentence.endsWith("🙂")).toBe(true);
    expect(sentence.length % 2).toBe(0);
  });

  it("returns a short sentence that contains an emoji", () => {
    const text = "Hello 🙂 world.";
    const sentence = contextSentenceForOffset(text, "en", text.indexOf("🙂"), 2);
    expect(sentence).toBe("Hello 🙂 world.");
  });
});
