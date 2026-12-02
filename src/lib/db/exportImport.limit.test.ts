import { describe, expect, it } from "vitest";
import { MAX_LOOKUPS, MAX_TEXT_CHARS, MAX_TEXTS_MB } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { parseExportPayload } from "./exportImport";

function text(id: string, content: string) {
  return {
    id,
    title: "Passage",
    language: "en",
    languageLabel: "English",
    content,
    created_at: 1,
  };
}

describe("parseExportPayload size limits", () => {
  it("refuses one passage over the per-text cap and names that nothing was imported", () => {
    const result = parseExportPayload({
      version: 1,
      texts: [text("a", "x".repeat(MAX_TEXT_CHARS + 1))],
      lookups: [],
      contexts: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Nothing was imported");
      expect(result.error).toContain("already stored stay");
    }
  });

  it("refuses a file over the total text cap", () => {
    const content = "🙂".repeat(MAX_TEXT_CHARS);
    const count = Math.ceil((MAX_TEXTS_MB * 1024 * 1024) / (MAX_TEXT_CHARS * 4)) + 1;
    const result = parseExportPayload({
      version: 1,
      texts: Array.from({ length: count }, (_, index) =>
        text(`t${index}`, content),
      ),
      lookups: [],
      contexts: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain(`${MAX_TEXTS_MB} MB`);
      expect(result.error).toContain("Nothing was imported");
      expect(result.error).toContain("already stored stay");
    }
  });

  it("refuses a file with too many lookup rows", () => {
    const result = parseExportPayload({
      version: 1,
      texts: [],
      lookups: Array.from({ length: MAX_LOOKUPS + 1 }, (_, index) => ({
        id: `l${index}`,
        language: "en",
        edition: "en",
        surface: "word",
        sentence: "",
        lemma: null,
        status: "found" as const,
        looked_up_at: 1,
      })),
      contexts: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Nothing was imported");
      expect(result.error).toContain("history already stored stays");
    }
  });

  it("normalizes imported contexts to deterministic ids and keeps the oldest duplicate", () => {
    const result = parseExportPayload({
      version: 1,
      texts: [],
      lookups: [],
      contexts: [
        {
          id: "legacy-uuid-1",
          language: "la",
          lemma: "rosa",
          sentence: "Rosa est.",
          created_at: 20,
        },
        {
          id: "legacy-uuid-2",
          language: "la",
          lemma: "rosa",
          sentence: "Rosa est.",
          created_at: 10,
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.contexts).toHaveLength(1);
    expect(result.value.contexts[0]).toMatchObject({
      id: contextId("la", "rosa", "Rosa est."),
      created_at: 10,
    });
    expect(result.value.skipped).toEqual([
      { kind: "context", id: "legacy-uuid-1", reason: "duplicate sentence" },
    ]);
  });
});
