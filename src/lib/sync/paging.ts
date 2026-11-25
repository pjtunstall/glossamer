/** A pull page is ordered by id. `next` is the last id returned, exclusive. */
export type IdCursorPage = {
  done: boolean;
  next: string | null;
};

export type DeletionCursor = {
  kind: "text" | "lookup" | "context";
  id: string;
};

export type DeletionCursorPage = {
  done: boolean;
  next: DeletionCursor | null;
};

export type PullCursors = {
  texts: string | null;
  lookups: string | null;
  contexts: string | null;
  deletions: DeletionCursor | null;
};

export type PullProgress = {
  cursors: PullCursors;
  done: {
    texts: boolean;
    lookups: boolean;
    contexts: boolean;
    deletions: boolean;
  };
};

export type PullPageCursors = {
  texts: IdCursorPage;
  lookups: IdCursorPage;
  contexts: IdCursorPage;
  deletions: DeletionCursorPage;
};

export function initialPullProgress(): PullProgress {
  return {
    cursors: { texts: null, lookups: null, contexts: null, deletions: null },
    done: { texts: false, lookups: false, contexts: false, deletions: false },
  };
}

export function pullIsComplete(progress: PullProgress): boolean {
  return (
    progress.done.texts &&
    progress.done.lookups &&
    progress.done.contexts &&
    progress.done.deletions
  );
}

/**
 * Rows the local store should hold after one page.
 * A page adds the rows it carries. It never removes a local row just
 * because that row was left off the page, including when the page
 * finishes its kind. Tombstone ids are the only removals.
 */
export function rowsAfterPullPage<T extends { id: string }>(input: {
  local: readonly T[];
  page: readonly T[];
  tombstoneIds: readonly string[];
  kindComplete: boolean;
}): T[] {
  void input.kindComplete;
  const drop = new Set(input.tombstoneIds);
  const kept: T[] = [];
  const seen = new Set<string>();
  for (const row of input.local) {
    if (drop.has(row.id)) continue;
    kept.push(row);
    seen.add(row.id);
  }
  for (const row of input.page) {
    if (drop.has(row.id) || seen.has(row.id)) continue;
    kept.push(row);
    seen.add(row.id);
  }
  return kept;
}

/** `fetched` is the ordered query with one extra row past `limit`, when one exists. */
export function sliceIdPage<T extends { id: string }>(
  fetched: readonly T[],
  limit: number,
): { rows: T[]; done: boolean; next: string | null } {
  const done = fetched.length <= limit;
  const rows = done ? [...fetched] : fetched.slice(0, limit);
  const last = rows[rows.length - 1];
  return { rows, done, next: done || !last ? null : last.id };
}

export function sliceDeletionPage<T extends { kind: string; id: string }>(
  fetched: readonly T[],
  limit: number,
): { rows: T[]; done: boolean; next: DeletionCursor | null } {
  const done = fetched.length <= limit;
  const rows = done ? [...fetched] : fetched.slice(0, limit);
  const last = rows[rows.length - 1];
  if (done || !last) return { rows, done: true, next: null };
  if (last.kind !== "text" && last.kind !== "lookup" && last.kind !== "context") {
    return { rows, done: false, next: null };
  }
  return { rows, done: false, next: { kind: last.kind, id: last.id } };
}

function stepId(
  before: string | null,
  page: IdCursorPage,
): "done" | "advanced" | "stuck" {
  if (page.done) return "done";
  // Ids are ASCII (`isValidId`), so this matches Postgres `COLLATE "C"`.
  if (page.next && (before === null || page.next > before)) return "advanced";
  return "stuck";
}

function deletionRank(cursor: DeletionCursor): string {
  return `${cursor.kind}\0${cursor.id}`;
}

function stepDeletion(
  before: DeletionCursor | null,
  page: DeletionCursorPage,
): "done" | "advanced" | "stuck" {
  if (page.done) return "done";
  if (!page.next) return "stuck";
  if (before === null || deletionRank(page.next) > deletionRank(before)) {
    return "advanced";
  }
  return "stuck";
}

export function advancePull(
  progress: PullProgress,
  page: PullPageCursors,
): { status: "ok"; progress: PullProgress } | { status: "stuck" } {
  const next: PullProgress = {
    cursors: { ...progress.cursors },
    done: { ...progress.done },
  };
  const idKinds = ["texts", "lookups", "contexts"] as const;
  for (const kind of idKinds) {
    if (progress.done[kind]) continue;
    const step = stepId(progress.cursors[kind], page[kind]);
    if (step === "stuck") return { status: "stuck" };
    if (step === "done") next.done[kind] = true;
    else next.cursors[kind] = page[kind].next;
  }
  if (!progress.done.deletions) {
    const step = stepDeletion(progress.cursors.deletions, page.deletions);
    if (step === "stuck") return { status: "stuck" };
    if (step === "done") next.done.deletions = true;
    else next.cursors.deletions = page.deletions.next;
  }
  return { status: "ok", progress: next };
}

/** Query string for the next page. Finished kinds are not requested again. */
export function syncPageQuery(progress: PullProgress): string {
  const params = new URLSearchParams();
  if (progress.done.texts) params.set("textsDone", "1");
  else if (progress.cursors.texts) params.set("textsAfter", progress.cursors.texts);
  if (progress.done.lookups) params.set("lookupsDone", "1");
  else if (progress.cursors.lookups) {
    params.set("lookupsAfter", progress.cursors.lookups);
  }
  if (progress.done.contexts) params.set("contextsDone", "1");
  else if (progress.cursors.contexts) {
    params.set("contextsAfter", progress.cursors.contexts);
  }
  if (progress.done.deletions) params.set("deletionsDone", "1");
  else if (progress.cursors.deletions) {
    params.set("deletionsAfterKind", progress.cursors.deletions.kind);
    params.set("deletionsAfterId", progress.cursors.deletions.id);
  }
  return params.toString();
}
