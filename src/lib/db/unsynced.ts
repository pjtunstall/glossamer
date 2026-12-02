import { BYTES_PER_MB, SYNC_BATCH } from "@/lib/config";
import type { LimitCode } from "@/lib/limitMessages";
import { SyncAborted } from "@/lib/sync/abort";
import {
  sameLookupBody,
  sameTextFields,
  tombstoneIdSet,
} from "@/lib/sync/protocol";
import type {
  SyncAcceptedItem,
  SyncForkedText,
  SyncPullContextPayload,
  SyncPullDeletionPayload,
  SyncPullLookupPayload,
  SyncPullTextPayload,
} from "@/lib/sync/types";
import { estimateTextBytes } from "@/lib/validateLimits";
import type { GlossamerDB } from "./schema";
import type {
  ContextRow,
  DeletionRow,
  LookupRow,
  SyncMetaRow,
  TextRow,
} from "./types";

/** Soft byte cap per `POST /api/sync` batch for texts (~2 MiB, min 1 text). */
const MAX_PUSH_TEXT_BATCH_BYTES = 2 * BYTES_PER_MB;

function emptySyncedAt(value: string | undefined): boolean {
  return !value;
}

function needsPush(row: { synced_at: string; sync_error?: string }): boolean {
  return emptySyncedAt(row.synced_at) && !row.sync_error;
}

export async function readSyncMeta(db: GlossamerDB): Promise<SyncMetaRow> {
  const row = await db.meta.get("state");
  if (!row) {
    return { key: "state", account_epoch: 0, last_pulled_rev: 0 };
  }
  return row;
}

export async function writeSyncMeta(
  db: GlossamerDB,
  accountEpoch: number,
  lastPulledRev: number,
): Promise<void> {
  await db.meta.put({
    key: "state",
    account_epoch: accountEpoch,
    last_pulled_rev: lastPulledRev,
  });
}

/**
 * Reset previously synced local rows when `remote.accountEpoch` changed
 * (after Clear Data or Signed-In Import on another device).
 * Clean synced rows and local tombstones are removed; any unsynced local
 * rows keep their edits with `base_rev: 0` so offline work is not lost.
 */
export async function resetForNewAccountEpoch(
  db: GlossamerDB,
  accountEpoch: number,
  stillCurrent: () => boolean = () => true,
): Promise<void> {
  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.deletions, db.meta],
    async () => {
      for (const row of await db.texts.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) {
          await db.texts.delete(row.id);
        } else {
          const next: TextRow = { ...row, base_rev: 0 };
          delete next.sync_error;
          await db.texts.put(next);
        }
      }
      for (const row of await db.lookups.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) {
          await db.lookups.delete(row.id);
        } else {
          const next: LookupRow = { ...row, base_rev: 0 };
          delete next.sync_error;
          await db.lookups.put(next);
        }
      }
      for (const row of await db.contexts.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) {
          await db.contexts.delete(row.id);
        } else {
          const next: ContextRow = { ...row, base_rev: 0 };
          delete next.sync_error;
          await db.contexts.put(next);
        }
      }
      await db.deletions.clear();
      await db.meta.put({
        key: "state",
        account_epoch: accountEpoch,
        last_pulled_rev: 0,
      });
    },
  );
}

/**
 * Reset previously synced local rows when the server evicted tombstones newer
 * than this browser's `last_pulled_rev` (`resyncRequired: true`).
 * Unlike {@link resetForNewAccountEpoch}, this stays in the same account epoch:
 * dirty local rows keep their `base_rev`, and unsynced local deletions stay
 * queued so offline deletes still take effect on the next push.
 */
export async function resetForCompactedPull(
  db: GlossamerDB,
  accountEpoch: number,
  stillCurrent: () => boolean = () => true,
): Promise<void> {
  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.deletions, db.meta],
    async () => {
      for (const row of await db.texts.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) await db.texts.delete(row.id);
      }
      for (const row of await db.lookups.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) await db.lookups.delete(row.id);
      }
      for (const row of await db.contexts.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) await db.contexts.delete(row.id);
      }
      for (const row of await db.deletions.toArray()) {
        if (!stillCurrent()) throw new SyncAborted();
        if (row.synced_at) await db.deletions.delete([row.kind, row.id]);
      }
      await db.meta.put({
        key: "state",
        account_epoch: accountEpoch,
        last_pulled_rev: 0,
      });
    },
  );
}

export async function listUnsyncedTexts(
  db: GlossamerDB,
  limit = SYNC_BATCH,
): Promise<TextRow[]> {
  const rows = await db.texts.toArray();
  const out: TextRow[] = [];
  let bytes = 0;
  for (const row of rows) {
    if (!needsPush(row)) continue;
    const rowBytes = estimateTextBytes(row);
    if (out.length > 0 && bytes + rowBytes > MAX_PUSH_TEXT_BATCH_BYTES) {
      break;
    }
    out.push(row);
    bytes += rowBytes;
    if (out.length >= limit) break;
  }
  return out;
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
  const rows = await db.deletions.toArray();
  return rows.filter((row) => emptySyncedAt(row.synced_at)).slice(0, limit);
}

/** True if this database has any rows not yet acknowledged by the server. */
export async function hasUnsyncedRows(db: GlossamerDB): Promise<boolean> {
  const [texts, lookups, contexts, deletions] = await Promise.all([
    listUnsyncedTexts(db, 1),
    listUnsyncedLookups(db, 1),
    listUnsyncedContexts(db, 1),
    listUnsyncedDeletions(db, 1),
  ]);
  return texts.length + lookups.length + contexts.length + deletions.length > 0;
}

export async function markTextsSynced(
  db: GlossamerDB,
  sent: readonly TextRow[],
  accepted: readonly SyncAcceptedItem[],
  syncedAt: string,
): Promise<void> {
  if (accepted.length === 0) return;
  const sentById = new Map(sent.map((row) => [row.id, row]));
  await db.transaction("rw", db.texts, async () => {
    for (const item of accepted) {
      const row = await db.texts.get(item.id);
      if (!row) continue;
      const pushed = sentById.get(item.id);
      const unchanged = pushed ? sameTextFields(row, pushed) : true;
      const next: TextRow = {
        ...row,
        base_rev: item.rev,
        synced_at: unchanged ? syncedAt : "",
      };
      if (unchanged) delete next.sync_error;
      await db.texts.put(next);
    }
  });
}

export async function markLookupsSynced(
  db: GlossamerDB,
  sent: readonly LookupRow[],
  accepted: readonly SyncAcceptedItem[],
  syncedAt: string,
): Promise<void> {
  if (accepted.length === 0) return;
  const sentById = new Map(sent.map((row) => [row.id, row]));
  await db.transaction("rw", db.lookups, async () => {
    for (const item of accepted) {
      const row = await db.lookups.get(item.id);
      if (!row) continue;
      const pushed = sentById.get(item.id);
      const unchanged = pushed ? sameLookupBody(row, pushed) : true;
      const next: LookupRow = {
        ...row,
        base_rev: item.rev,
        synced_at: unchanged ? syncedAt : "",
      };
      if (unchanged) delete next.sync_error;
      await db.lookups.put(next);
    }
  });
}

export async function markContextsSynced(
  db: GlossamerDB,
  accepted: readonly SyncAcceptedItem[],
  syncedAt: string,
): Promise<void> {
  if (accepted.length === 0) return;
  await db.transaction("rw", db.contexts, async () => {
    for (const item of accepted) {
      const row = await db.contexts.get(item.id);
      if (!row) continue;
      const next: ContextRow = {
        ...row,
        base_rev: item.rev,
        synced_at: syncedAt,
      };
      delete next.sync_error;
      await db.contexts.put(next);
    }
  });
}

function fromIso(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? Date.now() : ms;
}

function toTextRow(payload: SyncPullTextPayload, syncedAt: string): TextRow {
  return {
    id: payload.id,
    title: payload.title,
    language: payload.language,
    languageLabel: payload.languageLabel,
    content: payload.content,
    created_at: fromIso(payload.createdAt),
    updated_at: fromIso(payload.updatedAt),
    synced_at: syncedAt,
    base_rev: payload.rev,
  };
}

export async function applyForkedTexts(
  db: GlossamerDB,
  forked: readonly SyncForkedText[],
  syncedAt: string,
): Promise<Map<string, string>> {
  const remapped = new Map<string, string>();
  if (forked.length === 0) return remapped;

  const now = Date.now();
  await db.transaction("rw", db.texts, db.deletions, async () => {
    for (const item of forked) {
      if (item.canonical) {
        await db.texts.put(toTextRow(item.canonical, syncedAt));
      } else {
        await db.texts.delete(item.oldId);
        await db.deletions.put({
          kind: "text",
          id: item.oldId,
          deleted_at: now,
          synced_at: syncedAt,
        });
      }
      await db.texts.put(toTextRow(item.forked, syncedAt));
      remapped.set(item.oldId, item.forked.id);
    }
  });

  return remapped;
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

export async function markDeletionsSynced(
  db: GlossamerDB,
  rows: readonly { kind: DeletionRow["kind"]; id: string }[],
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
 * The server already has a tombstone for these unedited creates. Drop the local
 * row and record a synced tombstone so it is not pushed again.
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
  const total =
    suppressed.texts.length +
    suppressed.lookups.length +
    suppressed.contexts.length;
  if (total === 0) return;

  const now = Date.now();
  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.deletions],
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

/**
 * Apply one delta pull slice and advance `last_pulled_rev` in a single
 * IndexedDB transaction.
 *
 * - Clean local rows are overwritten on matching `id` or inserted when new.
 * - Locally dirty rows (`!synced_at`) are left untouched so push resolves them.
 * - Remote tombstones remove clean local rows (and unedited creates), while
 *   preserving dirty texts with `base_rev > 0` so push can fork them.
 * - Re-created context sentences remove any older local tombstone.
 */
export async function applyDeltaPullSlice(
  db: GlossamerDB,
  input: {
    accountEpoch: number;
    cursor: number;
    syncedAt: string;
    texts: readonly SyncPullTextPayload[];
    lookups: readonly SyncPullLookupPayload[];
    contexts: readonly SyncPullContextPayload[];
    deletions: readonly SyncPullDeletionPayload[];
  },
  stillCurrent: () => boolean = () => true,
): Promise<{ texts: number; lookups: number; contexts: number }> {
  let pulledTexts = 0;
  let pulledLookups = 0;
  let pulledContexts = 0;

  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.deletions, db.meta],
    async () => {
      const localDead = await db.deletions.toArray();
      const unsyncedDeadTexts = tombstoneIdSet(
        localDead.filter((row) => !row.synced_at),
        "text",
      );
      const unsyncedDeadLookups = tombstoneIdSet(
        localDead.filter((row) => !row.synced_at),
        "lookup",
      );
      const unsyncedDeadContexts = tombstoneIdSet(
        localDead.filter((row) => !row.synced_at),
        "context",
      );

      for (const del of input.deletions) {
        if (!stillCurrent()) throw new SyncAborted();
        if (del.kind === "text") {
          const local = await db.texts.get(del.id);
          // Preserve offline edits to an already-synced text so push can fork it.
          if (local && !local.synced_at && (local.base_rev ?? 0) > 0) {
            continue;
          }
          if (local) await db.texts.delete(del.id);
        } else if (del.kind === "lookup") {
          await db.lookups.delete(del.id);
        } else {
          await db.contexts.delete(del.id);
        }
        await db.deletions.put({
          kind: del.kind,
          id: del.id,
          deleted_at: fromIso(del.deletedAt),
          synced_at: input.syncedAt,
        });
      }

      const sliceDeadTexts = tombstoneIdSet(input.deletions, "text");
      const sliceDeadLookups = tombstoneIdSet(input.deletions, "lookup");
      const sliceDeadContexts = tombstoneIdSet(input.deletions, "context");

      for (const remote of input.texts) {
        if (!stillCurrent()) throw new SyncAborted();
        if (unsyncedDeadTexts.has(remote.id) || sliceDeadTexts.has(remote.id)) {
          continue;
        }
        const local = await db.texts.get(remote.id);
        if (local && !local.synced_at) continue;
        await db.texts.put(toTextRow(remote, input.syncedAt));
        if (!local) pulledTexts += 1;
      }

      for (const remote of input.lookups) {
        if (!stillCurrent()) throw new SyncAborted();
        if (
          unsyncedDeadLookups.has(remote.id) ||
          sliceDeadLookups.has(remote.id)
        ) {
          continue;
        }
        const local = await db.lookups.get(remote.id);
        if (local && !local.synced_at) continue;
        const row: LookupRow = {
          id: remote.id,
          language: remote.language,
          edition: remote.edition,
          surface: remote.surface,
          sentence: remote.sentence,
          lemma: remote.lemma,
          status: remote.status,
          looked_up_at: fromIso(remote.lookedUpAt),
          synced_at: input.syncedAt,
          base_rev: remote.rev,
          ...(remote.chain && remote.chain.length > 0
            ? { chain: remote.chain }
            : {}),
        };
        await db.lookups.put(row);
        if (!local) pulledLookups += 1;
      }

      for (const remote of input.contexts) {
        if (!stillCurrent()) throw new SyncAborted();
        if (unsyncedDeadContexts.has(remote.id)) continue;
        // If a context was re-created at a higher rev than a tombstone in the same slice,
        // find whether the slice tombstone is newer.
        const sliceTombstone = input.deletions.find(
          (d) => d.kind === "context" && d.id === remote.id,
        );
        if (sliceTombstone && sliceTombstone.rev > remote.rev) continue;
        if (sliceDeadContexts.has(remote.id) && !sliceTombstone) continue;

        await db.deletions.delete(["context", remote.id]);
        const local = await db.contexts.get(remote.id);
        if (local && !local.synced_at) continue;
        const row: ContextRow = {
          id: remote.id,
          language: remote.language,
          lemma: remote.lemma,
          sentence: remote.sentence,
          created_at: fromIso(remote.createdAt),
          synced_at: input.syncedAt,
          base_rev: remote.rev,
        };
        await db.contexts.put(row);
        if (!local) pulledContexts += 1;
      }

      await db.meta.put({
        key: "state",
        account_epoch: input.accountEpoch,
        last_pulled_rev: input.cursor,
      });
    },
  );

  return {
    texts: pulledTexts,
    lookups: pulledLookups,
    contexts: pulledContexts,
  };
}
