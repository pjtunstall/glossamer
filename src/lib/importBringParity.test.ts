import { describe, expect, it } from "vitest";
import { MAX_TEXT_CHARS } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { parseExportPayload } from "@/lib/db/exportImport";
import { planGuestBring } from "@/lib/server/bringGuest";

function makeMint(prefix = "mint") {
  let n = 0;
  return () => `${prefix}_${++n}`;
}

const oversized = "a".repeat(MAX_TEXT_CHARS + 1);

describe("import and bring policies", () => {
  it("import refuses a file over the per-text cap", () => {
    const result = parseExportPayload({
      version: 1,
      texts: [
        {
          id: "keep",
          title: "Keep",
          language: "en",
          languageLabel: "English",
          content: "Stay.",
          created_at: 1,
        },
        {
          id: "big",
          title: "Big",
          language: "en",
          languageLabel: "English",
          content: oversized,
          created_at: 2,
        },
      ],
      lookups: [],
      contexts: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Nothing was imported");
    }
  });

  it("import skips an invalid row and reports it", () => {
    const result = parseExportPayload({
      version: 1,
      texts: [
        {
          id: "good",
          title: "Good",
          language: "en",
          languageLabel: "English",
          content: "Valid.",
          created_at: 1,
        },
        { id: "bad", language: "en" },
      ],
      lookups: [],
      contexts: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.texts.map((row) => row.id)).toEqual(["good"]);
    expect(result.value.skipped).toEqual([
      { kind: "text", id: "bad", reason: "missing required fields" },
    ]);
  });

  it("bring mints a new id for a missing or duplicate id", () => {
    const result = planGuestBring(
      {
        texts: [
          {
            title: "No id",
            language: "en",
            languageLabel: "English",
            content: "First.",
            created_at: 1,
          },
          {
            id: "same",
            title: "Has id",
            language: "en",
            languageLabel: "English",
            content: "Second.",
            created_at: 2,
          },
          {
            id: "same",
            title: "Dup id",
            language: "en",
            languageLabel: "English",
            content: "Third.",
            created_at: 3,
          },
        ],
        lookups: [
          {
            language: "en",
            surface: "word",
            status: "found",
            looked_up_at: 1,
          },
        ],
        contexts: [],
      },
      { now: 9, mintId: makeMint("new") },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.texts.map((row) => row.id)).toEqual([
      "new_1",
      "same",
      "new_2",
    ]);
    expect(result.lookups.map((row) => row.id)).toEqual(["new_3"]);
  });

  it("bring skips an oversized text and keeps the rest of the payload", () => {
    const result = planGuestBring({
      texts: [
        {
          id: "keep",
          title: "Keep",
          language: "en",
          languageLabel: "English",
          content: "Stay.",
          created_at: 1,
        },
        {
          id: "big",
          title: "Big",
          language: "en",
          languageLabel: "English",
          content: oversized,
          created_at: 2,
        },
      ],
      lookups: [],
      contexts: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.texts.map((row) => row.id)).toEqual(["keep"]);
    expect(result.skipped).toEqual([
      { kind: "text", id: "big", reason: "text_too_long" },
    ]);
  });

  it("import keeps the earliest of two matching context sentences", () => {
    const result = parseExportPayload({
      version: 1,
      texts: [],
      lookups: [],
      contexts: [
        {
          id: "later",
          language: "la",
          lemma: "rosa",
          sentence: "Rosa est.",
          created_at: 20,
        },
        {
          id: "earlier",
          language: "la",
          lemma: "rosa",
          sentence: "Rosa est.",
          created_at: 10,
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.contexts).toEqual([
      {
        id: contextId("la", "rosa", "Rosa est."),
        language: "la",
        lemma: "rosa",
        sentence: "Rosa est.",
        created_at: 10,
      },
    ]);
  });

  it("bring keeps the first of two matching context sentences in payload order", () => {
    const result = planGuestBring({
      texts: [],
      lookups: [],
      contexts: [
        {
          id: "later",
          language: "la",
          lemma: "rosa",
          sentence: "Rosa est.",
          created_at: 20,
        },
        {
          id: "earlier",
          language: "la",
          lemma: "rosa",
          sentence: "Rosa est.",
          created_at: 10,
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.contexts).toHaveLength(1);
    expect(result.contexts[0]?.id).toBe(contextId("la", "rosa", "Rosa est."));
    // Import keeps created_at 10. Bring keeps the first payload row, created_at 20.
    expect(result.contexts[0]?.createdAt.getTime()).toBe(20);
  });
});
