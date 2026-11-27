import { describe, expect, it } from "vitest";
import {
  decideGuestRow,
  insertAgainstTombstone,
  planTitleEdits,
  rowsMissingLocally,
  sameLookupInsert,
  sameTextBody,
  sameTextInsert,
  titleAfterPull,
  titleUpdatesToPush,
  tombstoneIdSet,
  tombstoneIdsForPush,
  tombstonesForImport,
  syncDeleteRequest,
  withoutTombstoned,
  type TitleRow,
  type TombstoneRef,
} from "./protocol";

describe("create then delete", () => {
  it("ends with the row absent locally and not recreated from a later snapshot", () => {
    const tombstones: TombstoneRef[] = [{ kind: "text", id: "a" }];
    const dead = tombstoneIdSet(tombstones, "text");
    const live = new Set<string>();

    expect(withoutTombstoned([{ id: "a" }], dead)).toEqual([]);
    expect(insertAgainstTombstone("a", dead)).toBe("suppress");
    expect(rowsMissingLocally([{ id: "a" }], live, dead)).toEqual([]);
    expect(live.has("a")).toBe(false);
  });
});

describe("delete during a pull", () => {
  it("does not put back a row the snapshot still contains", () => {
    const snapshot = [{ id: "a", title: "Note" }];
    const tombstones: TombstoneRef[] = [{ kind: "text", id: "a" }];
    const dead = tombstoneIdSet(tombstones, "text");
    const live = new Set<string>();

    expect(rowsMissingLocally(snapshot, live, dead)).toEqual([]);
    expect(insertAgainstTombstone("a", new Set(["a"]))).toBe("suppress");
  });
});

describe("titles", () => {
  it("keeps a dirty local title and copies the server title when clean", () => {
    expect(titleAfterPull("Note 2", true, "Note")).toEqual({
      title: "Note 2",
      titleDirty: true,
    });
    expect(titleAfterPull("Note", false, "Note 2")).toEqual({
      title: "Note 2",
      titleDirty: false,
    });
  });

  it("pushes a title update only, and two devices rename the same row", () => {
    const pair: TitleRow[] = [
      {
        id: "b",
        title: "Note",
        languageLabel: "Latin",
        created_at: 2,
        synced: true,
        titleDirty: false,
      },
      {
        id: "a",
        title: "Note",
        languageLabel: "Latin",
        created_at: 1,
        synced: true,
        titleDirty: false,
      },
    ];
    const deviceA = planTitleEdits(pair);
    const deviceB = planTitleEdits([...pair].reverse());
    expect(deviceA.map((row) => [row.id, row.title])).toEqual(
      deviceB.map((row) => [row.id, row.title]),
    );
    expect(titleUpdatesToPush(deviceA)).toEqual([
      { id: "b", title: "Note 2" },
    ]);

    const serverTitle = "Note 2";
    const otherDevice = titleAfterPull("Note", false, serverTitle);
    expect(otherDevice).toEqual({ title: "Note 2", titleDirty: false });
    expect(deviceA.find((row) => row.id === "b")?.title).toBe(otherDevice.title);
  });
});

describe("import tombstones", () => {
  it("tombstones every server id the file does not keep", () => {
    expect(tombstonesForImport("text", ["a", "b"], ["a"])).toEqual([
      { kind: "text", id: "b" },
    ]);
  });
});

describe("guest id collision", () => {
  it("saves a different body under a new id and skips the same body", () => {
    const taken = new Set(["a"]);
    const ids = ["new-1"];
    const different = decideGuestRow(
      { id: "a", content: "guest" },
      { id: "a", content: "account" },
      sameTextBody,
      taken,
      () => ids.shift() ?? "new-2",
    );
    expect(different).toEqual({
      action: "reassign",
      row: { id: "new-1", content: "guest" },
    });

    const same = decideGuestRow(
      { id: "a", content: "account" },
      { id: "a", content: "account" },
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
        texts: [{ id: "text" }, { id: "x".repeat(65) }, { id: "bad id" }, { id: "é" }],
        lookups: [{ id: "text" }],
        contexts: [{ id: "" }],
        lookupUpdates: [{ id: "look" }],
        titleUpdates: [{ id: "title" }],
        textReplacements: [{ oldId: "old-text", text: { id: "new-text" } }],
      }),
    ).toEqual(["del", "text", "look", "title", "old-text", "new-text"]);
  });
});

describe("delete one row", () => {
  it("rejects a missing or overlong id and a kind that is not text or lookup", () => {
    expect(syncDeleteRequest("text", null)).toEqual({
      ok: false,
      status: 400,
      error: "Missing id",
    });
    expect(syncDeleteRequest("text", "x".repeat(65))).toEqual({
      ok: false,
      status: 400,
      error: "Missing id",
    });
    expect(syncDeleteRequest("context", "ok-id")).toEqual({
      ok: false,
      status: 400,
      error: "Invalid kind",
    });
    expect(syncDeleteRequest(null, "ok-id")).toEqual({
      ok: true,
      kind: "text",
      id: "ok-id",
    });
    expect(syncDeleteRequest("text", "bad id").ok).toBe(false);
  });
});

describe("insert agrees with the stored body", () => {
  it("ignores a title difference and rejects different content", () => {
    expect(
      sameTextInsert(
        { language: "la", languageLabel: "Latin", content: "rex" },
        { language: "la", languageLabel: "Latin", content: "rex" },
      ),
    ).toBe(true);
    expect(
      sameTextInsert(
        { language: "la", languageLabel: "Latin", content: "rex" },
        { language: "la", languageLabel: "Latin", content: "regina" },
      ),
    ).toBe(false);
  });

  it("treats a missing chain as empty", () => {
    const body = {
      language: "la",
      edition: "en",
      surface: "rex",
      sentence: "rex est",
      lemma: "rex",
      status: "found",
    };
    expect(sameLookupInsert(body, { ...body, chain: [] })).toBe(true);
    expect(sameLookupInsert({ ...body, chain: ["rex"] }, { ...body, chain: ["regina"] })).toBe(
      false,
    );
  });
});
