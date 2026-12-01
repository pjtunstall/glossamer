import { describe, expect, it } from "vitest";
import { textEditKind } from "./textEdit";

const base = {
  title: "A",
  language: "la",
  languageLabel: "Latin",
  content: "rosa",
};

describe("textEditKind", () => {
  it("does nothing when the draft matches", () => {
    expect(textEditKind(base, { ...base })).toBe("noop");
  });

  it("updates in place on a title, language, or content edit", () => {
    expect(textEditKind(base, { ...base, title: "B" })).toBe("inplace");
    expect(
      textEditKind(base, {
        ...base,
        language: "en",
        languageLabel: "English",
      }),
    ).toBe("inplace");
    expect(textEditKind(base, { ...base, content: "rosa alba" })).toBe(
      "inplace",
    );
  });
});
