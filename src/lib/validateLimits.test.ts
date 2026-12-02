import { describe, expect, it } from "vitest";
import {
  MAX_TEXT_CHARS,
  MAX_TEXTS_BYTES,
  MAX_TITLE_CHARS,
} from "./config";
import { charLength } from "./charLength";
import {
  clampTitle,
  contentTooLong,
  estimateTextBytes,
  isValidId,
  normalizeTextFields,
  quotaWouldExceed,
} from "./validateLimits";

describe("estimateTextBytes", () => {
  it("matches the Postgres quota: exact UTF-8 byte lengths across the four fields", () => {
    expect(
      estimateTextBytes({
        title: "🙂", // 4 bytes
        language: "en", // 2 bytes
        languageLabel: "é", // 2 bytes
        content: "漢𐌰", // 3 + 4 = 7 bytes
      }),
    ).toBe(15);
  });
});

describe("contentTooLong", () => {
  it("accepts a text of MAX_TEXT_CHARS code points and rejects one more", () => {
    expect(contentTooLong("a".repeat(MAX_TEXT_CHARS))).toBeNull();
    expect(contentTooLong("🙂".repeat(MAX_TEXT_CHARS))).toBeNull();

    const tooLong = contentTooLong("🙂".repeat(MAX_TEXT_CHARS + 1));
    expect(tooLong?.code).toBe("text_too_long");
    expect(charLength("🙂".repeat(MAX_TEXT_CHARS + 1))).toBe(MAX_TEXT_CHARS + 1);
  });
});

describe("quotaWouldExceed", () => {
  it("allows a total equal to the cap and rejects one byte over", () => {
    expect(quotaWouldExceed(MAX_TEXTS_BYTES)).toBeNull();
    expect(quotaWouldExceed(MAX_TEXTS_BYTES + 1)?.code).toBe("texts_quota");
  });
});

describe("clampTitle / normalizeTextFields", () => {
  it("truncates a title to MAX_TITLE_CHARS code points", () => {
    expect(charLength(clampTitle("a".repeat(MAX_TITLE_CHARS + 12)))).toBe(
      MAX_TITLE_CHARS,
    );
    // A UTF-16 slice of the same count would cut the last emoji in half.
    const emoji = "🙂".repeat(MAX_TITLE_CHARS + 1);
    expect(clampTitle(emoji)).toBe("🙂".repeat(MAX_TITLE_CHARS));
  });

  it("rejects an empty title and a text over the character cap", () => {
    expect(
      normalizeTextFields({
        id: "text-1",
        title: "   ",
        language: "la",
        content: "hello",
      }).ok,
    ).toBe(false);

    const over = normalizeTextFields({
      id: "text-1",
      title: "Note",
      language: "la",
      content: "a".repeat(MAX_TEXT_CHARS + 1),
    });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error.code).toBe("text_too_long");
  });

  it("keeps a title that fits after trimming", () => {
    const result = normalizeTextFields({
      id: "text-1",
      title: "  Note  ",
      language: "la",
      languageLabel: "Latin",
      content: "hello",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.title).toBe("Note");
      expect(result.value.languageLabel).toBe("Latin");
    }
  });
});

describe("isValidId", () => {
  it("accepts an ASCII id and rejects spaces, marks, and an overlong id", () => {
    expect(isValidId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidId("bad id")).toBe(false);
    expect(isValidId("é")).toBe(false);
    expect(isValidId("x".repeat(65))).toBe(false);
  });
});
