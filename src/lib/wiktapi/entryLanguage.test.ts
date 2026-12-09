import { describe, expect, it } from "vitest";
import {
  entriesHaveLanguage,
  stampEntryLanguages,
  wordEntriesNeedLanguage,
} from "./entryLanguage";

function wordBody(
  entries: Array<Record<string, unknown>>,
): Record<string, unknown> {
  return { word: "casa", edition: "en", entries };
}

function definitionsBody(
  definitions: Array<Record<string, unknown>>,
): Record<string, unknown> {
  return { word: "casa", edition: "en", definitions };
}

describe("stampEntryLanguages", () => {
  it("copies the language name and part of speech when the lists pair", () => {
    const raw = wordBody([
      { senses: [{ glosses: ["house"] }] },
      { senses: [{ glosses: ["home"] }, { glosses: ["household"] }] },
    ]);
    const definitions = definitionsBody([
      { lang_code: "es", pos: "noun", senses: [{ glosses: ["house"] }] },
      {
        lang_code: "ast",
        pos: "noun",
        senses: [{ glosses: ["home"] }, { glosses: ["household"] }],
      },
    ]);

    expect(wordEntriesNeedLanguage(raw)).toBe(true);
    expect(stampEntryLanguages(raw, definitions)).toBe(true);
    expect(raw.entries).toEqual([
      {
        senses: [{ glosses: ["house"] }],
        lang_code: "es",
        lang: "Spanish",
        pos: "noun",
      },
      {
        senses: [{ glosses: ["home"] }, { glosses: ["household"] }],
        lang_code: "ast",
        lang: "Asturian",
        pos: "noun",
      },
    ]);
    expect(
      entriesHaveLanguage(
        raw.entries as Array<{ lang_code?: string }>,
      ),
    ).toBe(true);
  });

  it("does not write labels when a pair has a different number of senses", () => {
    const raw = wordBody([{ senses: [{ glosses: ["house"] }] }]);
    const definitions = definitionsBody([
      {
        lang_code: "es",
        pos: "noun",
        senses: [{ glosses: ["house"] }, { glosses: ["home"] }],
      },
    ]);

    expect(stampEntryLanguages(raw, definitions)).toBe(false);
    expect(raw.entries).toEqual([{ senses: [{ glosses: ["house"] }] }]);
  });

  it("keeps a language the word entry already has", () => {
    const raw = wordBody([
      {
        lang_code: "es",
        lang: "Spanish",
        pos: "noun",
        senses: [{ glosses: ["house"] }],
      },
    ]);

    expect(wordEntriesNeedLanguage(raw)).toBe(false);
    expect(
      stampEntryLanguages(
        raw,
        definitionsBody([
          { lang_code: "it", pos: "verb", senses: [{ glosses: ["house"] }] },
        ]),
      ),
    ).toBe(true);
    expect((raw.entries as Array<Record<string, unknown>>)[0]).toMatchObject({
      lang_code: "es",
      lang: "Spanish",
      pos: "noun",
    });
  });

  it("names Old Khmer when DisplayNames echoes the code", () => {
    const raw = wordBody([{ senses: [{ glosses: ["finished"] }] }]);
    const definitions = definitionsBody([
      { lang_code: "okz", pos: "verb", senses: [{ glosses: ["finished"] }] },
    ]);

    expect(stampEntryLanguages(raw, definitions)).toBe(true);
    expect((raw.entries as Array<Record<string, unknown>>)[0]).toMatchObject({
      lang_code: "okz",
      lang: "Old Khmer",
      pos: "verb",
    });
  });
});
