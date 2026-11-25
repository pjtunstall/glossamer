import { describe, expect, it } from "vitest";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import { collectLemmas } from "./lemmas";

function entry(
  formOf: string[] = [],
  altOf: string[] = [],
): TrimmedWordResponse["entries"][number] {
  return {
    senses: [
      {
        form_of: formOf.map((word) => ({ word })),
        alt_of: altOf.map((word) => ({ word })),
      },
    ],
    sounds: [],
    forms: [],
  };
}

describe("collectLemmas", () => {
  it("collects form-of and alt-of targets once, keeping the first spelling", () => {
    const response: TrimmedWordResponse = {
      word: "dichas",
      edition: "en",
      entries: [
        entry(["dicho", "dicha"]),
        entry(["Dicho"]),
        entry([], [" dicha "]),
      ],
    };
    expect(collectLemmas(response, "es")).toEqual(["dicho", "dicha"]);
  });

  it("skips a blank target", () => {
    const response: TrimmedWordResponse = {
      word: "x",
      edition: "en",
      entries: [entry(["  ", "lemma"])],
    };
    expect(collectLemmas(response, "en")).toEqual(["lemma"]);
  });

  it("folds duplicates with the text language, so English keeps I distinct from ı", () => {
    const response: TrimmedWordResponse = {
      word: "x",
      edition: "en",
      entries: [entry(["I", "ı"])],
    };
    expect(collectLemmas(response, "en")).toEqual(["I", "ı"]);
    expect(collectLemmas(response, "tr")).toEqual(["I"]);
  });
});
