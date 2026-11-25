import { describe, expect, it } from "vitest";
import { importNote } from "./importNote";

describe("importNote", () => {
  it("counts the imported rows when nothing was skipped", () => {
    expect(
      importNote({ texts: 2, lookups: 3, contexts: 1, skipped: [] }),
    ).toBe("Imported 2 texts, 3 lookups, 1 contexts.");
  });

  it("appends up to three skipped rows", () => {
    const note = importNote({
      texts: 1,
      lookups: 0,
      contexts: 0,
      skipped: [
        { kind: "text", id: "", reason: "too long" },
        { kind: "lookup", id: "abc", reason: "bad language" },
        { kind: "context", id: "def", reason: "orphan" },
        { kind: "text", id: "ghi", reason: "duplicate" },
      ],
    });
    expect(note).toBe(
      "Imported 1 texts, 0 lookups, 0 contexts. Skipped 4: text (no id) (too long); lookup abc (bad language); context def (orphan).",
    );
  });
});
