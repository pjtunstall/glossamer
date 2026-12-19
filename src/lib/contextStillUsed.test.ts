import { describe, expect, it } from "vitest";
import { contextSentenceStillUsed } from "./contextStillUsed";

describe("contextSentenceStillUsed", () => {
  it("is false when no remaining lookup names the sentence", () => {
    expect(contextSentenceStillUsed([], "Un café noir.")).toBe(false);
    expect(contextSentenceStillUsed(["Autre phrase."], "Un café noir.")).toBe(
      false,
    );
  });

  it("is true when a remaining lookup still names the sentence after clamping", () => {
    expect(
      contextSentenceStillUsed(["  Un café noir.  "], "Un café noir."),
    ).toBe(true);
  });
});
