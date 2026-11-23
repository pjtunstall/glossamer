import { SYNC_BATCH } from "@/lib/config";
import { getDb } from "./schema";
import type { ContextRow, LookupRow, TextRow } from "./types";

function emptySyncedAt(value: string | undefined): boolean {
  return !value;
}

export async function listUnsyncedTexts(
  limit = SYNC_BATCH,
): Promise<TextRow[]> {
  const rows = await getDb().texts.toArray();
  return rows
    .filter((row) => emptySyncedAt(row.synced_at))
    .slice(0, limit);
}

export async function listUnsyncedLookups(
  limit = SYNC_BATCH,
): Promise<LookupRow[]> {
  const rows = await getDb().lookups.toArray();
  return rows.filter((row) => emptySyncedAt(row.synced_at)).slice(0, limit);
}

export async function listUnsyncedContexts(
  limit = SYNC_BATCH,
): Promise<ContextRow[]> {
  const rows = await getDb().contexts.toArray();
  return rows.filter((row) => emptySyncedAt(row.synced_at)).slice(0, limit);
}

/** True if the active DB has any rows not yet acknowledged by the server. */
export async function hasUnsyncedRows(): Promise<boolean> {
  const [texts, lookups, contexts] = await Promise.all([
    listUnsyncedTexts(1),
    listUnsyncedLookups(1),
    listUnsyncedContexts(1),
  ]);
  return texts.length + lookups.length + contexts.length > 0;
}

export async function markTextsSynced(
  ids: string[],
  syncedAt: string,
): Promise<void> {
  if (ids.length === 0) return;
  const db = getDb();
  await db.transaction("rw", db.texts, async () => {
    for (const id of ids) {
      const row = await db.texts.get(id);
      if (row) await db.texts.put({ ...row, synced_at: syncedAt });
    }
  });
}

export async function markLookupsSynced(
  ids: string[],
  syncedAt: string,
): Promise<void> {
  if (ids.length === 0) return;
  const db = getDb();
  await db.transaction("rw", db.lookups, async () => {
    for (const id of ids) {
      const row = await db.lookups.get(id);
      if (row) await db.lookups.put({ ...row, synced_at: syncedAt });
    }
  });
}

export async function markContextsSynced(
  ids: string[],
  syncedAt: string,
): Promise<void> {
  if (ids.length === 0) return;
  const db = getDb();
  await db.transaction("rw", db.contexts, async () => {
    for (const id of ids) {
      const row = await db.contexts.get(id);
      if (row) await db.contexts.put({ ...row, synced_at: syncedAt });
    }
  });
}

/** Insert remote rows that are missing locally (matched by id). */
export async function putMissingRows(input: {
  texts: TextRow[];
  lookups: LookupRow[];
  contexts: ContextRow[];
}): Promise<{ texts: number; lookups: number; contexts: number }> {
  const db = getDb();
  let texts = 0;
  let lookups = 0;
  let contexts = 0;

  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    async () => {
      for (const row of input.texts) {
        const existing = await db.texts.get(row.id);
        if (existing) continue;
        await db.texts.put(row);
        texts += 1;
      }
      for (const row of input.lookups) {
        const existing = await db.lookups.get(row.id);
        if (existing) continue;
        await db.lookups.put(row);
        lookups += 1;
      }
      for (const row of input.contexts) {
        const existing = await db.contexts.get(row.id);
        if (existing) continue;
        await db.contexts.put(row);
        contexts += 1;
      }
    },
  );

  return { texts, lookups, contexts };
}
