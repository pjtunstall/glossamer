import { describe, expect, it } from "vitest";
import type { LanguageOption } from "@/lib/languages/types";
import { languageFromEnter } from "./languageFromEnter";

function language(code: string, label: string): LanguageOption {
  return { code, label, entryCount: 1 };
}

const greek = language("el", "Greek");
const ancient = language("grc", "Ancient Greek");
const languages = [greek, ancient];

describe("languageFromEnter", () => {
  it("prefers an exact label over the highlighted row", () => {
    expect(languageFromEnter(languages, [ancient, greek], 0, "Greek")).toBe(
      greek,
    );
  });

  it("uses the highlighted row when the query is not an exact label", () => {
    expect(languageFromEnter(languages, [ancient, greek], 1, "gr")).toBe(greek);
  });

  it("uses the only match when nothing is highlighted", () => {
    expect(languageFromEnter(languages, [ancient], 4, "anc")).toBe(ancient);
  });

  it("falls back to an exact code", () => {
    expect(languageFromEnter(languages, [], 0, "el")).toBe(greek);
  });

  it("returns null when the list has not loaded and nothing is highlighted", () => {
    expect(languageFromEnter(null, [], 0, "el")).toBeNull();
  });
});
