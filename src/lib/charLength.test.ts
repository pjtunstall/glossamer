import { describe, expect, it } from "vitest";
import { charLength, truncateChars } from "./charLength";

describe("charLength", () => {
  it("counts code points, including a surrogate pair as one", () => {
    expect(charLength("")).toBe(0);
    expect(charLength("cafe")).toBe(4);
    expect("🙂".length).toBe(2);
    expect(charLength("🙂")).toBe(1);
    expect(charLength("a🙂b")).toBe(3);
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
