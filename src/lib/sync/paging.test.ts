import { describe, expect, it } from "vitest";
import {
  advanceRevCursor,
  applyDeltaToRows,
  needsCompactedResync,
  parseFullParam,
  parseSinceParam,
  sliceDeltaByRev,
  syncSliceQuery,
} from "./paging";

describe("parseSinceParam, parseFullParam, and syncSliceQuery", () => {
  it("parses non-negative safe integers and defaults invalid values to 0", () => {
    expect(parseSinceParam(null)).toBe(0);
    expect(parseSinceParam("")).toBe(0);
    expect(parseSinceParam("-5")).toBe(0);
    expect(parseSinceParam("12.3")).toBe(0);
    expect(parseSinceParam("abc")).toBe(0);
    expect(parseSinceParam("42")).toBe(42);
    expect(parseFullParam(null)).toBe(false);
    expect(parseFullParam("0")).toBe(false);
    expect(parseFullParam("1")).toBe(true);
    expect(parseFullParam("true")).toBe(true);
    expect(syncSliceQuery(0)).toBe("");
    expect(syncSliceQuery(0, true)).toBe("");
    expect(syncSliceQuery(42)).toBe("since=42");
    expect(syncSliceQuery(42, true)).toBe("since=42&full=1");
  });
});

describe("needsCompactedResync", () => {
  it("requires a clean full pull only when a delta cursor is behind tombstoneFloorRev", () => {
    expect(needsCompactedResync(0, 600, false)).toBe(false);
    expect(needsCompactedResync(599, 600, false)).toBe(true);
    expect(needsCompactedResync(600, 600, false)).toBe(false);
    expect(needsCompactedResync(601, 600, false)).toBe(false);
    expect(needsCompactedResync(599, 600, true)).toBe(false);
    expect(needsCompactedResync(500, 0, false)).toBe(false);
  });
});

describe("advanceRevCursor", () => {
  it("advances across unfinished slices and catches a stuck cursor", () => {
    const first = advanceRevCursor(0, 500, false);
    expect(first).toEqual({ status: "advanced", cursor: 500 });

    const stuck = advanceRevCursor(500, 500, false);
    expect(stuck).toEqual({ status: "stuck" });

    const backward = advanceRevCursor(500, 400, false);
    expect(backward).toEqual({ status: "stuck" });

    const finished = advanceRevCursor(500, 500, true);
    expect(finished).toEqual({ status: "done", cursor: 500 });
  });
});

describe("sliceDeltaByRev", () => {
  it("merges the lowest-rev changes across all four tables and reports cursor", () => {
    const firstSlice = sliceDeltaByRev({
      since: 0,
      limit: 3,
      serverLastRev: 5,
      texts: [
        { id: "t1", rev: 1 },
        { id: "t2", rev: 5 },
      ],
      lookups: [{ id: "l1", rev: 2 }],
      contexts: [{ id: "c1", rev: 4 }],
      deletions: [{ kind: "text", id: "t0", rev: 3 }],
    });

    expect(firstSlice.done).toBe(false);
    expect(firstSlice.cursor).toBe(3);
    expect(firstSlice.texts.map((r) => r.id)).toEqual(["t1"]);
    expect(firstSlice.lookups.map((r) => r.id)).toEqual(["l1"]);
    expect(firstSlice.deletions.map((r) => r.id)).toEqual(["t0"]);
    expect(firstSlice.contexts).toEqual([]);

    const secondSlice = sliceDeltaByRev({
      since: 3,
      limit: 3,
      serverLastRev: 5,
      texts: [{ id: "t2", rev: 5 }],
      lookups: [],
      contexts: [{ id: "c1", rev: 4 }],
      deletions: [],
    });

    expect(secondSlice.done).toBe(true);
    expect(secondSlice.cursor).toBe(5);
    expect(secondSlice.contexts.map((r) => r.id)).toEqual(["c1"]);
    expect(secondSlice.texts.map((r) => r.id)).toEqual(["t2"]);
  });

  it("returns serverLastRev and done=true when no rows changed since cursor", () => {
    // The cursor has to jump to the server rev. Returning `since` would stall the next pull.
    const empty = sliceDeltaByRev({
      since: 12,
      limit: 500,
      serverLastRev: 40,
      texts: [],
      lookups: [],
      contexts: [],
      deletions: [],
    });
    expect(empty).toEqual({
      texts: [],
      lookups: [],
      contexts: [],
      deletions: [],
      cursor: 40,
      done: true,
    });
  });
});

describe("applyDeltaToRows", () => {
  it("overwrites clean local rows, leaves dirty local edits untouched, and applies tombstones", () => {
    // dirty-deleted survives because baseRev > 0: an offline edit of a row the server already had.
    const next = applyDeltaToRows({
      local: [
        { id: "clean-unchanged", synced: true, body: "v1", baseRev: 1 },
        { id: "clean-updated", synced: true, body: "v1", baseRev: 2 },
        { id: "dirty-edit", synced: false, body: "local-v2", baseRev: 3 },
        { id: "clean-deleted", synced: true, body: "gone", baseRev: 4 },
        { id: "dirty-deleted", synced: false, body: "keep-to-fork", baseRev: 5 },
      ],
      incoming: [
        { id: "clean-updated", synced: true, body: "server-v2", baseRev: 8 },
        { id: "dirty-edit", synced: true, body: "server-v2", baseRev: 9 },
        { id: "brand-new", synced: true, body: "fresh", baseRev: 10 },
      ],
      tombstoneIds: new Set(["clean-deleted", "dirty-deleted"]),
      preserveDirtyEditsOnTombstone: true,
    });

    expect(next).toEqual([
      { id: "clean-unchanged", synced: true, body: "v1", baseRev: 1 },
      { id: "clean-updated", synced: true, body: "server-v2", baseRev: 8 },
      { id: "dirty-edit", synced: false, body: "local-v2", baseRev: 3 },
      { id: "dirty-deleted", synced: false, body: "keep-to-fork", baseRev: 5 },
      { id: "brand-new", synced: true, body: "fresh", baseRev: 10 },
    ]);
  });
});
