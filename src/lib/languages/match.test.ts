import { describe, expect, it } from "vitest";
import type { LanguageOption } from "./types";
import { matchesLanguageQuery } from "./match";

function language(code: string, label: string): LanguageOption {
  return { code, label, entryCount: 1 };
}

describe("matchesLanguageQuery", () => {
  const ancientGreek = language("grc", "Ancient Greek");
  const westernMari = language("chm", "Western Mari");
  const german = language("de", "German");

  it("matches an empty query, a code prefix, and a label prefix", () => {
    expect(matchesLanguageQuery(ancientGreek, "")).toBe(true);
    expect(matchesLanguageQuery(ancientGreek, "  ")).toBe(true);
    expect(matchesLanguageQuery(ancientGreek, "grc")).toBe(true);
    expect(matchesLanguageQuery(ancientGreek, "anc")).toBe(true);
  });

  it("matches a single token against any word in the label", () => {
    expect(matchesLanguageQuery(language("el", "Ancient Greek"), "gr")).toBe(
      true,
    );
    expect(matchesLanguageQuery(german, "ge")).toBe(true);
  });

  it("matches successive words of a multi-word query", () => {
    expect(matchesLanguageQuery(westernMari, "western mari")).toBe(true);
    expect(matchesLanguageQuery(westernMari, "mari western")).toBe(false);
  });

  it("rejects a query that matches neither the code nor the label", () => {
    expect(matchesLanguageQuery(german, "french")).toBe(false);
  });
});
