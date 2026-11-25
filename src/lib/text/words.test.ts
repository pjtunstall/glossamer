import { describe, expect, it } from "vitest";
import { foldForLanguage, normaliseHeadwords } from "./words";

describe("normaliseHeadwords", () => {
  it("tries the exact surface, then its lowercase form", () => {
    expect(normaliseHeadwords("Hello", "en")).toEqual(["Hello", "hello"]);
  });

  it("also tries Latin without diacritics", () => {
    expect(normaliseHeadwords("Wǣron", "la")).toEqual([
      "Wǣron",
      "wǣron",
      "Wæron",
      "wæron",
    ]);
  });

  it("rewrites Old English eth to thorn on the lowercase candidates", () => {
    expect(normaliseHeadwords("Wið", "ang")).toEqual(["Wið", "wið", "wiþ"]);
  });

  it("leaves diacritics in place for languages that are not Latin or Old English", () => {
    expect(normaliseHeadwords("Äpfel", "de")).toEqual(["Äpfel", "äpfel"]);
  });

  it("folds an English I to i, including when the browser locale would use Turkish", () => {
    expect(foldForLanguage("I", "en")).toBe("i");
    expect(foldForLanguage("I", "tr")).toBe("ı");
    expect(foldForLanguage("I", "?")).toBe("i");
    expect(normaliseHeadwords("I", "en")).toEqual(["I", "i"]);
  });
});
