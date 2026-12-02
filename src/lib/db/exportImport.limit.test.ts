import { describe, expect, it } from "vitest";
import { MAX_LOOKUPS, MAX_TEXT_CHARS, MAX_TEXTS_MB } from "@/lib/config";
import type { GlossamerDB } from "./schema";
import { importGuestData } from "./exportImport";

// No methods. A refusal has to return before importGuestData opens a transaction.
const db = {} as GlossamerDB;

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

describe("importGuestData size limits", () => {
  it("refuses one passage over the per-text cap and names that nothing was imported", async () => {
    const result = await importGuestData(db, {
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

  it("refuses a file over the total text cap without deleting stored passages", async () => {
    // 4-byte astral characters count as 4 UTF-8 bytes each, matching Postgres octet_length.
    const content = "🙂".repeat(MAX_TEXT_CHARS);
    const count = Math.ceil((MAX_TEXTS_MB * 1024 * 1024) / (MAX_TEXT_CHARS * 4)) + 1;
    const result = await importGuestData(db, {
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

  it("refuses a file with too many lookup rows", async () => {
    const result = await importGuestData(db, {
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
});
