import { describe, expect, it } from "vitest";
import { textEditKind } from "./textEdit";
import {
  heldReplacementIds,
  replacementBytesAfter,
  replacementQuota,
} from "@/lib/sync/textReplace";
import { MAX_TEXTS_BYTES } from "@/lib/config";

const synced = {
  title: "A",
  language: "la",
  languageLabel: "Latin",
  content: "rosa",
  synced_at: "2026-01-01T00:00:00.000Z",
};

describe("textEditKind", () => {
  it("does nothing when the draft matches", () => {
    expect(
      textEditKind(synced, {
        title: "A",
        language: "la",
        languageLabel: "Latin",
        content: "rosa",
      }),
    ).toBe("noop");
  });

  it("keeps a synced id when only the title changes", () => {
    expect(
      textEditKind(synced, {
        title: "B",
        language: "la",
        languageLabel: "Latin",
        content: "rosa",
      }),
    ).toBe("title");
  });

  it("replaces a synced row when the body or language changes", () => {
    expect(
      textEditKind(synced, {
        title: "A",
        language: "la",
        languageLabel: "Latin",
        content: "rosa alba",
      }),
    ).toBe("replace");
    expect(
      textEditKind(synced, {
        title: "A",
        language: "en",
        languageLabel: "English",
        content: "rosa",
      }),
    ).toBe("replace");
  });

  it("updates an unsynced row in place", () => {
    expect(
      textEditKind(
        { ...synced, synced_at: "" },
        {
          title: "A",
          language: "la",
          languageLabel: "Latin",
          content: "rosa alba",
        },
      ),
    ).toBe("inplace");
  });
});

describe("text replacement quota", () => {
  it("frees the old row before charging the new one", () => {
    expect(
      replacementBytesAfter({
        usedBytes: 100,
        oldBytes: 40,
        oldPresent: true,
        newBytes: 50,
        newPresent: false,
      }),
    ).toBe(110);
  });

  it("does not charge a new row that is already stored", () => {
    expect(
      replacementBytesAfter({
        usedBytes: 100,
        oldBytes: 40,
        oldPresent: true,
        newBytes: 50,
        newPresent: true,
      }),
    ).toBe(60);
  });

  it("refuses when the replacement would pass the cap", () => {
    const failure = replacementQuota({
      usedBytes: MAX_TEXTS_BYTES,
      oldBytes: 0,
      oldPresent: false,
      newBytes: 2,
      newPresent: false,
    });
    expect(failure?.code).toBe("texts_quota");
  });
});

describe("held replacement tombstones", () => {
  it("holds the old id while the new row still points at it", () => {
    expect(
      heldReplacementIds([
        { replaces_id: "old" },
        {},
        { replaces_id: "other" },
      ]),
    ).toEqual(new Set(["old", "other"]));
  });
});
