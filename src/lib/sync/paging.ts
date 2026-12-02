/**
 * Single-cursor revision paging for `GET /api/sync?since=<rev>`.
 *
 * Every row and tombstone for a user receives a strictly increasing `rev`.
 * Each pull slice returns the lowest-`rev` changes after `since` across
 * texts, lookups, contexts, and deletions, advancing a single integer `cursor`.
 */

export function parseSinceParam(raw: string | null): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 0) return 0;
  return n;
}

export function parseFullParam(raw: string | null): boolean {
  return raw === "1" || raw === "true";
}

export function syncSliceQuery(since: number, fullPull = false): string {
  if (since <= 0) return "";
  const base = `since=${encodeURIComponent(String(Math.floor(since)))}`;
  return fullPull ? `${base}&full=1` : base;
}

/**
 * True when a delta pull cursor predates evicted tombstones and the client
 * must drop clean synced rows and re-pull from `since = 0`. Continuation
 * slices of a full pull that started at `since = 0` (`fullPull = true`) skip
 * this check because the client holds no pre-existing clean rows.
 */
export function needsCompactedResync(
  since: number,
  tombstoneFloorRev: number,
  fullPull: boolean,
): boolean {
  return !fullPull && since > 0 && since < tombstoneFloorRev;
}

export function advanceRevCursor(
  before: number,
  sliceCursor: number,
  done: boolean,
): { status: "done" | "advanced"; cursor: number } | { status: "stuck" } {
  if (!Number.isSafeInteger(sliceCursor) || sliceCursor < 0) {
    return { status: "stuck" };
  }
  if (done) {
    return { status: "done", cursor: Math.max(before, sliceCursor) };
  }
  if (sliceCursor > before) {
    return { status: "advanced", cursor: sliceCursor };
  }
  return { status: "stuck" };
}

type RevTagged<T> = T & { rev: number; id: string };
type DeletionRevTagged<T> = T & { rev: number; kind: string; id: string };

/**
 * Merge up to `limit` lowest-`rev` changes across all four tables.
 * Any items sharing the exact boundary `rev` are included together so
 * `rev > cursor` on the next request never skips a tied row.
 */
export function sliceDeltaByRev<
  TText extends RevTagged<object>,
  TLookup extends RevTagged<object>,
  TContext extends RevTagged<object>,
  TDeletion extends DeletionRevTagged<object>,
>(input: {
  since: number;
  limit: number;
  serverLastRev: number;
  texts: readonly TText[];
  lookups: readonly TLookup[];
  contexts: readonly TContext[];
  deletions: readonly TDeletion[];
}): {
  texts: TText[];
  lookups: TLookup[];
  contexts: TContext[];
  deletions: TDeletion[];
  cursor: number;
  done: boolean;
} {
  type Entry =
    | { tag: "text"; rev: number; tie: string; row: TText }
    | { tag: "lookup"; rev: number; tie: string; row: TLookup }
    | { tag: "context"; rev: number; tie: string; row: TContext }
    | { tag: "deletion"; rev: number; tie: string; row: TDeletion };

  const all: Entry[] = [
    ...input.texts.map(
      (row): Entry => ({ tag: "text", rev: row.rev, tie: `1:${row.id}`, row }),
    ),
    ...input.lookups.map(
      (row): Entry => ({ tag: "lookup", rev: row.rev, tie: `2:${row.id}`, row }),
    ),
    ...input.contexts.map(
      (row): Entry => ({
        tag: "context",
        rev: row.rev,
        tie: `3:${row.id}`,
        row,
      }),
    ),
    ...input.deletions.map(
      (row): Entry => ({
        tag: "deletion",
        rev: row.rev,
        tie: `4:${row.kind}:${row.id}`,
        row,
      }),
    ),
  ];

  all.sort((a, b) => {
    if (a.rev !== b.rev) return a.rev - b.rev;
    return a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0;
  });

  if (all.length <= input.limit) {
    const maxItemRev = all.length > 0 ? all[all.length - 1]!.rev : input.since;
    return {
      texts: [...input.texts],
      lookups: [...input.lookups],
      contexts: [...input.contexts],
      deletions: [...input.deletions],
      cursor: Math.max(input.since, input.serverLastRev, maxItemRev),
      done: true,
    };
  }

  const boundaryRev = all[input.limit - 1]!.rev;
  let end = input.limit;
  while (end < all.length && all[end]!.rev === boundaryRev) {
    end += 1;
  }

  const kept = all.slice(0, end);
  const done = end === all.length;
  const texts: TText[] = [];
  const lookups: TLookup[] = [];
  const contexts: TContext[] = [];
  const deletions: TDeletion[] = [];
  for (const entry of kept) {
    if (entry.tag === "text") texts.push(entry.row);
    else if (entry.tag === "lookup") lookups.push(entry.row);
    else if (entry.tag === "context") contexts.push(entry.row);
    else deletions.push(entry.row);
  }

  return {
    texts,
    lookups,
    contexts,
    deletions,
    cursor: done
      ? Math.max(input.since, input.serverLastRev, boundaryRev)
      : boundaryRev,
    done,
  };
}

/**
 * Pure helper for applying a pulled delta slice to local rows of one kind:
 * - Dirty local rows (`!row.synced`) stay untouched so push resolves them.
 * - Clean local rows are overwritten on matching `id`, or deleted on tombstone.
 * - Dirty texts with `baseRev > 0` survive a tombstone so push can fork them.
 */
export function applyDeltaToRows<
  T extends { id: string; synced: boolean; baseRev?: number },
>(input: {
  local: readonly T[];
  incoming: readonly T[];
  tombstoneIds: ReadonlySet<string>;
  preserveDirtyEditsOnTombstone?: boolean;
}): T[] {
  const incomingById = new Map(input.incoming.map((row) => [row.id, row]));
  const result: T[] = [];
  const seen = new Set<string>();

  for (const row of input.local) {
    seen.add(row.id);
    if (input.tombstoneIds.has(row.id)) {
      if (
        input.preserveDirtyEditsOnTombstone &&
        !row.synced &&
        (row.baseRev ?? 0) > 0
      ) {
        result.push(row);
      }
      continue;
    }
    if (!row.synced) {
      result.push(row);
      continue;
    }
    const updated = incomingById.get(row.id);
    result.push(updated ?? row);
  }

  for (const row of input.incoming) {
    if (seen.has(row.id) || input.tombstoneIds.has(row.id)) continue;
    result.push(row);
  }

  return result;
}
