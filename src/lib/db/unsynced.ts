import { SYNC_BATCH } from "@/lib/config";
import { SyncAborted } from "@/lib/sync/abort";
import type { GlossamerDB } from "./schema";
import type { ContextRow, DeletionRow, LookupRow, TextRow } from "./types";
import { contextKey } from "@/lib/sync/contextRules";
import { rowsMissingLocally, tombstoneIdSet } from "@/lib/sync/protocol";
import { heldReplacementIds } from "@/lib/sync/textReplace";
import type { LimitCode } from "@/lib/limitMessages";

function emptySyncedAt(value: string | undefined): boolean {
  return !value;
}

function needsPush(row: {
  synced_at: string;
  sync_error?: string;
  found_dirty?: boolean;
}): boolean {
  return emptySyncedAt(row.synced_at) && !row.sync_error && !row.found_dirty;
}

export async function listUnsyncedTexts(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<TextRow[]> {
  const rows = await db.texts.toArray();
  return rows
    .filter((row) => needsPush(row) && !row.replaces_id)
    .slice(0, limit);
}

/** New texts that must be stored in the same server transaction as their old id. */
export async function listTextReplacements(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<TextRow[]> {
  const rows = await db.texts.toArray();
  return rows
    .filter((row) => needsPush(row) && Boolean(row.replaces_id))
    .slice(0, limit);
}

export async function listUnsyncedLookups(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<LookupRow[]> {
  const rows = await db.lookups.toArray();
  return rows.filter((row) => needsPush(row)).slice(0, limit);
}

export async function listUnsyncedContexts(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<ContextRow[]> {
  const rows = await db.contexts.toArray();
  return rows.filter((row) => needsPush(row)).slice(0, limit);
}

export async function listUnsyncedDeletions(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<DeletionRow[]> {
  const [rows, texts] = await Promise.all([
    db.deletions.toArray(),
    db.texts.toArray(),
  ]);
  const held = heldReplacementIds(texts);
  return rows
    .filter(
      (row) =>
        emptySyncedAt(row.synced_at) &&
        !(row.kind === "text" && held.has(row.id)),
    )
    .slice(0, limit);
}

/** Synced misses that became hits. Not sent as inserts. */
export async function listLookupUpdates(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<LookupRow[]> {
  const rows = await db.lookups.toArray();
  return rows.filter((row) => row.found_dirty === true).slice(0, limit);
}

export async function listTitleUpdates(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<TextRow[]> {
  const rows = await db.texts.toArray();
  return rows
    .filter((row) => Boolean(row.synced_at) && row.title_dirty === true)
    .slice(0, limit);
}

/** True if this database has any rows not yet acknowledged by the server. */
export async function hasUnsyncedRows(db: GlossamerDB): Promise<boolean> {
  const [texts, lookups, contexts, deletions, titles, lookupUpdates, replacements] =
    await Promise.all([
      listUnsyncedTexts(db, 1),
      listUnsyncedLookups(db, 1),
      listUnsyncedContexts(db, 1),
      listUnsyncedDeletions(db, 1),
      listTitleUpdates(db, 1),
      listLookupUpdates(db, 1),
      listTextReplacements(db, 1),
    ]);
  return (
    texts.length +
      lookups.length +
      contexts.length +
      deletions.length +
      titles.length +
      lookupUpdates.length +
      replacements.length >
    0
  );
}

export async function markTextsSynced(
  db: GlossamerDB,
  ids: string[],
  syncedAt: string,
): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction("rw", db.texts, async () => {
    for (const id of ids) {
      const row = await db.texts.get(id);
      if (row) {
        const next: TextRow = {
          ...row,
          synced_at: syncedAt,
          title_dirty: false,
        };
        delete next.replaces_id;
        await db.texts.put(next);
      }
    }
  });
}

export async function markLookupsSynced(
  db: GlossamerDB,
  ids: string[],
  syncedAt: string,
): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction("rw", db.lookups, async () => {
    for (const id of ids) {
      const row = await db.lookups.get(id);
      if (row) await db.lookups.put({ ...row, synced_at: syncedAt });
    }
  });
}

export async function markLookupUpdatesSynced(
  db: GlossamerDB,
  sent: { id: string; lemma: string | null; chain: string[] }[],
  acceptedIds: string[],
  syncedAt: string,
): Promise<void> {
  if (acceptedIds.length === 0) return;
  const accepted = new Set(acceptedIds);
  const sentById = new Map(sent.map((row) => [row.id, row]));
  await db.transaction("rw", db.lookups, async () => {
    for (const id of accepted) {
      const row = await db.lookups.get(id);
      if (!row) continue;
      const pushed = sentById.get(id);
      const changed =
        pushed !== undefined &&
        (row.lemma !== pushed.lemma ||
          JSON.stringify(row.chain ?? []) !== JSON.stringify(pushed.chain));
      await db.lookups.put({
        ...row,
        synced_at: syncedAt,
        found_dirty: changed,
      });
    }
  });
}

export async function markContextsSynced(
  db: GlossamerDB,
  ids: string[],
  syncedAt: string,
): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction("rw", db.contexts, async () => {
    for (const id of ids) {
      const row = await db.contexts.get(id);
      if (row) await db.contexts.put({ ...row, synced_at: syncedAt });
    }
  });
}

function withoutSyncError<T extends { sync_error?: LimitCode }>(row: T): T {
  if (!row.sync_error) return row;
  const next = { ...row };
  delete next.sync_error;
  return next;
}

/** Remember a refusal so the row is left out of later batches. */
export async function parkSyncRejections(
  db: GlossamerDB,
  rejected: { kind: "text" | "lookup" | "context"; id: string; code: LimitCode }[],
): Promise<void> {
  if (rejected.length === 0) return;
  await db.transaction("rw", db.texts, db.lookups, db.contexts, async () => {
    for (const item of rejected) {
      if (item.kind === "text") {
        const row = await db.texts.get(item.id);
        if (row) await db.texts.put({ ...row, sync_error: item.code });
      } else if (item.kind === "lookup") {
        const row = await db.lookups.get(item.id);
        if (row) await db.lookups.put({ ...row, sync_error: item.code });
      } else {
        const row = await db.contexts.get(item.id);
        if (row) await db.contexts.put({ ...row, sync_error: item.code });
      }
    }
  });
}

/** Clear parked refusals so the next sync sends the rows again. */
export async function clearSyncErrors(db: GlossamerDB): Promise<void> {
  await db.transaction("rw", db.texts, db.lookups, db.contexts, async () => {
    for (const row of await db.texts.toArray()) {
      if (row.sync_error) await db.texts.put(withoutSyncError(row));
    }
    for (const row of await db.lookups.toArray()) {
      if (row.sync_error) await db.lookups.put(withoutSyncError(row));
    }
    for (const row of await db.contexts.toArray()) {
      if (row.sync_error) await db.contexts.put(withoutSyncError(row));
    }
  });
}

export async function hasParkedRows(db: GlossamerDB): Promise<boolean> {
  const [texts, lookups, contexts] = await Promise.all([
    db.texts.toArray(),
    db.lookups.toArray(),
    db.contexts.toArray(),
  ]);
  return [...texts, ...lookups, ...contexts].some((row) => Boolean(row.sync_error));
}

/**
 * The server stored this sentence under another id. Delete the local
 * duplicate and keep the server id, already synced.
 */
export async function settleContextDuplicates(
  db: GlossamerDB,
  settled: { droppedId: string; canonicalId: string }[],
  syncedAt: string,
): Promise<void> {
  if (settled.length === 0) return;
  await db.transaction("rw", db.contexts, async () => {
    for (const item of settled) {
      if (item.droppedId === item.canonicalId) continue;
      const dropped = await db.contexts.get(item.droppedId);
      const canonical = await db.contexts.get(item.canonicalId);
      if (dropped) await db.contexts.delete(item.droppedId);
      if (canonical) {
        await db.contexts.put({
          ...withoutSyncError(canonical),
          synced_at: syncedAt,
        });
      } else if (dropped) {
        await db.contexts.put({
          ...withoutSyncError(dropped),
          id: item.canonicalId,
          synced_at: syncedAt,
        });
      }
    }
  });
}

export async function markDeletionsSynced(
  db: GlossamerDB,
  rows: { kind: DeletionRow["kind"]; id: string }[],
  syncedAt: string,
): Promise<void> {
  if (rows.length === 0) return;
  await db.transaction("rw", db.deletions, async () => {
    for (const row of rows) {
      const existing = await db.deletions.get([row.kind, row.id]);
      if (!existing) continue;
      await db.deletions.put({ ...existing, synced_at: syncedAt });
    }
  });
}

/**
 * The server already has a tombstone for these ids. Drop the local row and
 * record a synced tombstone so it is not pushed again.
 */
export async function suppressTombstonedIds(
  db: GlossamerDB,
  suppressed: {
    texts: string[];
    lookups: string[];
    contexts: string[];
  },
  syncedAt: string,
): Promise<void> {
  const now = Date.now();
  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    db.deletions,
    async () => {
      for (const id of suppressed.texts) {
        await db.texts.delete(id);
        await db.deletions.put({
          kind: "text",
          id,
          deleted_at: now,
          synced_at: syncedAt,
        });
      }
      for (const id of suppressed.lookups) {
        await db.lookups.delete(id);
        await db.deletions.put({
          kind: "lookup",
          id,
          deleted_at: now,
          synced_at: syncedAt,
        });
      }
      for (const id of suppressed.contexts) {
        await db.contexts.delete(id);
        await db.deletions.put({
          kind: "context",
          id,
          deleted_at: now,
          synced_at: syncedAt,
        });
      }
    },
  );
}

export async function applyRemoteDeletions(
  db: GlossamerDB,
  rows: DeletionRow[],
  stillCurrent: () => boolean = () => true,
): Promise<void> {
  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    db.deletions,
    async () => {
      for (const row of rows) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.kind === "text") await db.texts.delete(row.id);
        else if (row.kind === "lookup") await db.lookups.delete(row.id);
        else await db.contexts.delete(row.id);
        await db.deletions.put(row);
      }
    },
  );
}

/** Copy server titles onto local rows that are not title_dirty. */
export async function applyServerTitles(
  db: GlossamerDB,
  remote: { id: string; title: string }[],
  stillCurrent: () => boolean = () => true,
): Promise<void> {
  await db.transaction("rw", db.texts, async () => {
    for (const row of remote) {
      if (!stillCurrent()) throw new SyncAborted();
      const local = await db.texts.get(row.id);
      if (!local || local.title_dirty) continue;
      if (local.title === row.title) continue;
      await db.texts.put({ ...local, title: row.title, title_dirty: false });
    }
  });
}

export async function markTitleUpdatesSynced(
  db: GlossamerDB,
  sent: { id: string; title: string }[],
  acceptedIds: string[],
  syncedAt: string,
): Promise<void> {
  const accepted = new Set(acceptedIds);
  const sentTitle = new Map(sent.map((row) => [row.id, row.title]));
  await db.transaction("rw", db.texts, async () => {
    for (const id of accepted) {
      const row = await db.texts.get(id);
      if (!row) continue;
      const pushed = sentTitle.get(id);
      await db.texts.put({
        ...row,
        synced_at: syncedAt,
        title_dirty: pushed !== undefined && row.title !== pushed,
      });
    }
  });
}

/** Insert remote rows that are missing locally and not tombstoned. */
export async function putMissingRows(
  db: GlossamerDB,
  input: {
    texts: TextRow[];
    lookups: LookupRow[];
    contexts: ContextRow[];
  },
  stillCurrent: () => boolean = () => true,
): Promise<{ texts: number; lookups: number; contexts: number }> {
  let texts = 0;
  let lookups = 0;
  let contexts = 0;

  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    db.deletions,
    async () => {
      const dead = await db.deletions.toArray();
      const deadTexts = tombstoneIdSet(dead, "text");
      const deadLookups = tombstoneIdSet(dead, "lookup");
      const deadContexts = tombstoneIdSet(dead, "context");
      const localTextIds = new Set((await db.texts.toArray()).map((row) => row.id));
      const localLookupIds = new Set(
        (await db.lookups.toArray()).map((row) => row.id),
      );
      const localContexts = await db.contexts.toArray();
      const localContextIds = new Set(localContexts.map((row) => row.id));
      const localByTriple = new Map(
        localContexts.map((row) => [contextKey(row), row.id]),
      );
      for (const row of rowsMissingLocally(input.texts, localTextIds, deadTexts)) {
        if (!stillCurrent()) throw new SyncAborted();
        await db.texts.put(row);
        texts += 1;
      }
      for (const row of rowsMissingLocally(
        input.lookups,
        localLookupIds,
        deadLookups,
      )) {
        if (!stillCurrent()) throw new SyncAborted();
        await db.lookups.put(row);
        lookups += 1;
      }
      for (const row of rowsMissingLocally(
        input.contexts,
        localContextIds,
        deadContexts,
      )) {
        if (!stillCurrent()) throw new SyncAborted();
        const otherId = localByTriple.get(contextKey(row));
        if (otherId && otherId !== row.id) await db.contexts.delete(otherId);
        await db.contexts.put(row);
        localByTriple.set(contextKey(row), row.id);
        contexts += 1;
      }
    },
  );

  return { texts, lookups, contexts };
}
