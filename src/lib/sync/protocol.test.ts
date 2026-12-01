import { describe, expect, it } from "vitest";
import { parseExportPayload } from "@/lib/db/exportImport";
import { contextId } from "./contextId";
import {
  decideGuestRow,
  decideTextPush,
  planTitleEdits,
  sameLookupBody,
  sameTextBody,
  tombstoneIdSet,
  tombstoneIdsForPush,
  withoutTombstoned,
  type TitleRow,
  type TombstoneRef,
} from "./protocol";

describe("create then delete", () => {
  it("omits a locally tombstoned id from live row pushes", () => {
    const tombstones: TombstoneRef[] = [{ kind: "text", id: "a" }];
    const dead = tombstoneIdSet(tombstones, "text");
    expect(withoutTombstoned([{ id: "a" }], dead)).toEqual([]);
  });
});

describe("decideTextPush", () => {
  const stored = {
    title: "Passage",
    language: "la",
    languageLabel: "Latin",
    content: "rosa",
    rev: 5,
  };

  it("inserts a new id when not stored and not tombstoned", () => {
    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "la",
          languageLabel: "Latin",
          content: "rosa",
          baseRev: 0,
        },
        undefined,
        false,
      ),
    ).toEqual({ action: "insert" });
  });

  it("treats an identical retry as an idempotent noop", () => {
    expect(
      decideTextPush({ ...stored, baseRev: 0 }, stored, false),
    ).toEqual({ action: "noop" });
  });

  it("updates body or language in place when baseRev matches stored.rev", () => {
    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "la",
          languageLabel: "Latin",
          content: "rosa alba",
          baseRev: 5,
        },
        stored,
        false,
      ),
    ).toEqual({ action: "update" });

    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "it",
          languageLabel: "Italian",
          content: "rosa",
          baseRev: 5,
        },
        stored,
        false,
      ),
    ).toEqual({ action: "update" });
  });

  it("updates title in place without forking even when baseRev is stale", () => {
    expect(
      decideTextPush(
        {
          title: "Passage 2",
          language: "la",
          languageLabel: "Latin",
          content: "rosa",
          baseRev: 3,
        },
        stored,
        false,
      ),
    ).toEqual({ action: "update" });
  });

  it("forks under a new id when baseRev is stale and body or language changed", () => {
    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "la",
          languageLabel: "Latin",
          content: "rosa rubra",
          baseRev: 3,
        },
        stored,
        false,
      ),
    ).toEqual({ action: "fork" });

    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "la",
          languageLabel: "Latin",
          content: "rosa rubra",
          baseRev: 0,
        },
        stored,
        false,
      ),
    ).toEqual({ action: "fork" });
  });

  it("suppresses an unedited create against a tombstone, and forks an offline edit", () => {
    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "la",
          languageLabel: "Latin",
          content: "rosa",
          baseRev: 0,
        },
        undefined,
        true,
      ),
    ).toEqual({ action: "suppress" });

    expect(
      decideTextPush(
        {
          title: "Passage",
          language: "la",
          languageLabel: "Latin",
          content: "rosa rubra",
          baseRev: 5,
        },
        undefined,
        true,
      ),
    ).toEqual({ action: "fork" });
  });
});

describe("titles", () => {
  it("disambiguates deterministically across devices and marks only the renamed row unsynced", () => {
    const pair: TitleRow[] = [
      {
        id: "b",
        title: "Note",
        languageLabel: "Latin",
        created_at: 2,
        synced: true,
      },
      {
        id: "a",
        title: "Note",
        languageLabel: "Latin",
        created_at: 1,
        synced: true,
      },
    ];
    const deviceA = planTitleEdits(pair);
    const deviceB = planTitleEdits([...pair].reverse());
    expect(deviceA.map((row) => [row.id, row.title, row.synced])).toEqual(
      deviceB.map((row) => [row.id, row.title, row.synced]),
    );
    expect(deviceA.find((row) => row.id === "a")).toMatchObject({
      title: "Note",
      synced: true,
    });
    expect(deviceA.find((row) => row.id === "b")).toMatchObject({
      title: "Note 2",
      synced: false,
    });
  });
});

describe("guest id collision", () => {
  it("saves a different body or different language under a new id and skips an identical body+language", () => {
    const taken = new Set(["a"]);
    const ids = ["new-1", "new-2"];
    const base = {
      id: "a",
      language: "la",
      languageLabel: "Latin",
      content: "rosa",
    };

    const differentContent = decideGuestRow(
      { ...base, content: "regina" },
      base,
      sameTextBody,
      taken,
      () => ids.shift() ?? "fallback",
    );
    expect(differentContent).toEqual({
      action: "reassign",
      row: { ...base, id: "new-1", content: "regina" },
    });

    const differentLanguage = decideGuestRow(
      { ...base, language: "it", languageLabel: "Italian" },
      base,
      sameTextBody,
      taken,
      () => ids.shift() ?? "fallback",
    );
    expect(differentLanguage).toEqual({
      action: "reassign",
      row: { ...base, id: "new-2", language: "it", languageLabel: "Italian" },
    });

    const same = decideGuestRow(
      { ...base },
      base,
      sameTextBody,
      taken,
      () => "unused",
    );
    expect(same).toEqual({ action: "skip" });
  });
});

describe("tombstones in one push", () => {
  it("names only the valid ids in that request", () => {
    expect(
      tombstoneIdsForPush({
        deletions: [{ id: "del" }],
        texts: [
          { id: "text" },
          { id: "x".repeat(65) },
          { id: "bad id" },
          { id: "é" },
        ],
        lookups: [{ id: "look" }],
        contexts: [{ id: "" }],
      }),
    ).toEqual(["del", "text", "look"]);
  });
});

describe("lookup comparison and export parsing", () => {
  it("treats a missing chain as empty in sameLookupBody", () => {
    const body = {
      language: "la",
      edition: "en",
      surface: "rex",
      sentence: "rex est",
      lemma: "rex",
      status: "found",
    };
    expect(sameLookupBody(body, { ...body, chain: [] })).toBe(true);
    expect(
      sameLookupBody({ ...body, chain: ["rex"] }, { ...body, chain: ["regina"] }),
    ).toBe(false);
  });

  it("normalizes imported contexts to deterministic ids and deduplicates triples", () => {
    const parsed = parseExportPayload({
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
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.contexts).toHaveLength(1);
    expect(parsed.value.contexts[0]).toMatchObject({
      id: contextId("la", "rosa", "Rosa est."),
      created_at: 10,
    });
    expect(parsed.value.skipped).toEqual([
      { kind: "context", id: "legacy-uuid-1", reason: "duplicate sentence" },
    ]);
  });
});
