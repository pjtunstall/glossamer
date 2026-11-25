import { describe, expect, it } from "vitest";
import {
  advancePull,
  initialPullProgress,
  pullIsComplete,
  rowsAfterPullPage,
  sliceIdPage,
  syncPageQuery,
} from "./paging";

const row = (id: string) => ({ id });

describe("rowsAfterPullPage", () => {
  it("keeps local rows an intermediate page left out", () => {
    const next = rowsAfterPullPage({
      local: [row("a"), row("b"), row("c")],
      page: [row("d")],
      tombstoneIds: [],
      kindComplete: false,
    });
    expect(next.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("still keeps omitted local rows when the page finishes the kind", () => {
    const next = rowsAfterPullPage({
      local: [row("a"), row("b"), row("c")],
      page: [row("a")],
      tombstoneIds: [],
      kindComplete: true,
    });
    expect(next.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("removes only ids a tombstone names", () => {
    const next = rowsAfterPullPage({
      local: [row("a"), row("b"), row("c")],
      page: [row("d")],
      tombstoneIds: ["b"],
      kindComplete: false,
    });
    expect(next.map((item) => item.id)).toEqual(["a", "c", "d"]);
  });
});

describe("pull pages", () => {
  it("stops only after every kind, including deletions, is done", () => {
    let progress = initialPullProgress();
    expect(pullIsComplete(progress)).toBe(false);
    const first = advancePull(progress, {
      texts: { done: true, next: null },
      lookups: { done: false, next: "m" },
      contexts: { done: true, next: null },
      deletions: { done: true, next: null },
    });
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    progress = first.progress;
    expect(pullIsComplete(progress)).toBe(false);
    expect(syncPageQuery(progress)).toContain("lookupsAfter=m");
    expect(syncPageQuery(progress)).toContain("textsDone=1");
    expect(syncPageQuery(progress)).toContain("deletionsDone=1");
    expect(syncPageQuery(progress)).not.toContain("textsAfter");

    const second = advancePull(progress, {
      texts: { done: true, next: null },
      lookups: { done: true, next: null },
      contexts: { done: true, next: null },
      deletions: { done: true, next: null },
    });
    expect(second.status).toBe("ok");
    if (second.status !== "ok") return;
    expect(pullIsComplete(second.progress)).toBe(true);
  });

  it("treats a cursor that does not move forward as an unfinished pull", () => {
    const progress = initialPullProgress();
    const started = advancePull(progress, {
      texts: { done: true, next: null },
      lookups: { done: false, next: "m" },
      contexts: { done: true, next: null },
      deletions: { done: true, next: null },
    });
    expect(started.status).toBe("ok");
    if (started.status !== "ok") return;
    const stuck = advancePull(started.progress, {
      texts: { done: true, next: null },
      lookups: { done: false, next: "m" },
      contexts: { done: true, next: null },
      deletions: { done: true, next: null },
    });
    expect(stuck.status).toBe("stuck");
  });

  it("ends a page on the last id and marks an exact page done", () => {
    const partial = sliceIdPage([row("a"), row("b"), row("c")], 2);
    expect(partial.rows.map((item) => item.id)).toEqual(["a", "b"]);
    expect(partial.done).toBe(false);
    expect(partial.next).toBe("b");
    const exact = sliceIdPage([row("a"), row("b")], 2);
    expect(exact.done).toBe(true);
    expect(exact.next).toBeNull();
  });
});
