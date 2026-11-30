import { describe, expect, it } from "vitest";
import { foldForLanguage, normaliseHeadwords } from "./words";

describe("normaliseHeadwords", () => {
  it("tries the exact surface, then its lowercase form", () => {
    expect(normaliseHeadwords("Hello", "en")).toEqual(["Hello", "hello"]);
  });

  it("looks up Latin only with diacritics removed", () => {
    expect(normaliseHeadwords("Wǣron", "la")).toEqual(["Wæron", "wæron"]);
  });

  it("looks up Old English only with diacritics removed", () => {
    expect(normaliseHeadwords("Wǣron", "ang")).toEqual(["Wæron", "wæron"]);
  });

  it("rewrites Old English eth to thorn on the lowercase candidates", () => {
    expect(normaliseHeadwords("Wið", "ang")).toEqual(["Wið", "wið", "wiþ"]);
  });

  it("tries a marked spelling first, then the same spelling without diacritics", () => {
    expect(normaliseHeadwords("Äpfel", "de")).toEqual([
      "Äpfel",
      "äpfel",
      "Apfel",
      "apfel",
    ]);
    expect(normaliseHeadwords("amō", "?")).toEqual(["amō", "amo"]);
    expect(normaliseHeadwords("Wǣron", "?")).toEqual([
      "Wǣron",
      "wǣron",
      "Wæron",
      "wæron",
    ]);
  });

  it("folds an English I to i, including when the browser locale would use Turkish", () => {
    expect(foldForLanguage("I", "en")).toBe("i");
    expect(foldForLanguage("I", "tr")).toBe("ı");
    expect(foldForLanguage("I", "?")).toBe("i");
    expect(normaliseHeadwords("I", "en")).toEqual(["I", "i"]);
  });
});
