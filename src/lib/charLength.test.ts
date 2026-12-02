import { describe, expect, it } from "vitest";
import { charLength, truncateChars, utf8ByteLength } from "./charLength";

describe("charLength", () => {
  it("counts code points, including a surrogate pair as one", () => {
    expect(charLength("")).toBe(0);
    expect(charLength("cafe")).toBe(4);
    expect("🙂".length).toBe(2);
    expect(charLength("🙂")).toBe(1);
    expect(charLength("a🙂b")).toBe(3);
  });
});

describe("utf8ByteLength", () => {
  it("matches TextEncoder across 1-, 2-, 3-, and 4-byte UTF-8 sequences and lone surrogates", () => {
    const encoder = new TextEncoder();
    const samples = [
      "",
      "hello",
      "éüñ",
      "ελληνικά",
      "العربية",
      "漢字かな",
      "देवनागरी",
      "🙂",
      "𐌰𐌻𐌸", // Gothic (4-byte astral)
      "aé漢🙂",
      "\uD800", // lone high surrogate
      "\uDC00", // lone low surrogate
      "\uD800a", // lone high surrogate followed by ASCII
    ];
    for (const sample of samples) {
      expect(utf8ByteLength(sample)).toBe(encoder.encode(sample).byteLength);
    }
    expect(utf8ByteLength("a")).toBe(1);
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("漢")).toBe(3);
    expect(utf8ByteLength("🙂")).toBe(4);
    expect(utf8ByteLength("𐌰")).toBe(4);
  });
});

describe("truncateChars", () => {
  it("leaves a short string unchanged and drops nothing from the end of an exact fit", () => {
    expect(truncateChars("abc", 3)).toBe("abc");
    expect(truncateChars("abc", 10)).toBe("abc");
  });

  it("truncates on a code-point boundary and does not split an emoji", () => {
    expect(truncateChars("abcdef", 3)).toBe("abc");
    expect(truncateChars("🙂🙂", 1)).toBe("🙂");
    expect(charLength(truncateChars("🙂🙂", 1))).toBe(1);
  });

  it("returns an empty string when the limit is zero or negative", () => {
    expect(truncateChars("abc", 0)).toBe("");
    expect(truncateChars("abc", -1)).toBe("");
  });
});
