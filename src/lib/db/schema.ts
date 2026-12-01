import Dexie, { type EntityTable, type Table } from "dexie";
import { contextId } from "@/lib/sync/contextId";
import { bumpEpoch, noteSignedOut } from "@/lib/sync/epoch";
import { canonicalContexts } from "@/lib/sync/contextRules";
import type {
  ContextRow,
  DefinitionRow,
  DeletionRow,
  LookupRow,
  SyncMetaRow,
  TextRow,
} from "./types";

export type GlossamerDB = Dexie & {
  texts: EntityTable<TextRow, "id">;
  lookups: EntityTable<LookupRow, "id">;
  contexts: EntityTable<ContextRow, "id">;
  definitions: Table<DefinitionRow, [string, string, string]>;
  deletions: Table<DeletionRow, [string, string]>;
  meta: EntityTable<SyncMetaRow, "key">;
};

function createDb(name: string): GlossamerDB {
  const db = new Dexie(name) as GlossamerDB;

  db.version(1).stores({
    texts: "id, language, created_at",
    lookups: "id, [language+lemma], looked_up_at, language",
    contexts: "id, [language+lemma], [language+lemma+sentence]",
    definitions: "[edition+language+headword], last_accessed_at",
  });

  db.version(2).stores({
    deletions: "[kind+id]",
  });

  // Deduplicate before the unique index. Dexie builds indexes before the
  // upgrade callback, so the unique index is the following version.
  db.version(3)
    .stores({
      contexts: "id, [language+lemma], [language+lemma+sentence], created_at",
    })
    .upgrade(async (tx) => {
      const table = tx.table("contexts");
      const rows = (await table.toArray()) as ContextRow[];
      const keep = new Set(
        canonicalContexts(
          rows.map((row) => ({ ...row, createdAt: row.created_at })),
        ).map((row) => row.id),
      );
      for (const row of rows) {
        if (!keep.has(row.id)) await table.delete(row.id);
      }
    });

  db.version(4).stores({
    contexts: "id, [language+lemma], &[language+lemma+sentence]",
  });

  db.version(5)
    .stores({
      meta: "key",
    })
    .upgrade(async (tx) => {
      const textsTable = tx.table("texts");
      for (const raw of (await textsTable.toArray()) as (TextRow &
        Record<string, unknown>)[]) {
        const next: Record<string, unknown> = {
          ...raw,
          updated_at: raw.updated_at ?? raw.created_at,
          synced_at: "",
          base_rev: 0,
        };
        delete next.title_dirty;
        delete next.replaces_id;
        delete next.sync_error;
        await textsTable.put(next);
      }

      const lookupsTable = tx.table("lookups");
      for (const raw of (await lookupsTable.toArray()) as (LookupRow &
        Record<string, unknown>)[]) {
        const next: Record<string, unknown> = {
          ...raw,
          synced_at: "",
          base_rev: 0,
        };
        delete next.found_dirty;
        delete next.sync_error;
        await lookupsTable.put(next);
      }

      const contextsTable = tx.table("contexts");
      const oldContexts = (await contextsTable.toArray()) as (ContextRow &
        Record<string, unknown>)[];
      await contextsTable.clear();
      for (const raw of oldContexts) {
        const id = contextId(raw.language, raw.lemma, raw.sentence);
        const next: ContextRow = {
          id,
          language: raw.language,
          lemma: raw.lemma,
          sentence: raw.sentence,
          created_at: raw.created_at,
          synced_at: "",
          base_rev: 0,
        };
        await contextsTable.put(next);
      }

      await tx.table("deletions").clear();
      await tx.table("meta").clear();
    });

  return db;
}

let guestDb: GlossamerDB | null = null;
const userDbs = new Map<string, GlossamerDB>();
let activeUserId: string | null = null;

function getGuestDbInstance(): GlossamerDB {
  if (!guestDb) guestDb = createDb("glossamer-guest");
  return guestDb;
}

/** Guest IndexedDB (also used when signed out). */
export function getGuestDb(): GlossamerDB {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
  return getGuestDbInstance();
}

/** User id that {@link getDb} currently points at, or null for the guest database. */
export function getActiveUserId(): string | null {
  return activeUserId;
}

/**
 * Point subsequent {@link getDb} calls at the guest DB or a per-user DB.
 * A real change invalidates in-flight sync. Signing out re-opens the hold
 * so a guest session is not left in teardown.
 */
export function setDbUser(userId: string | null): void {
  if (userId === activeUserId) return;
  const signingOut = userId === null;
  activeUserId = userId;
  bumpEpoch();
  if (signingOut) noteSignedOut();
}

/** Active IndexedDB: guest, or `glossamer-user-{id}` when signed in. */
export function getDb(): GlossamerDB {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
  if (!activeUserId) return getGuestDbInstance();

  let db = userDbs.get(activeUserId);
  if (!db) {
    db = createDb(`glossamer-user-${activeUserId}`);
    userDbs.set(activeUserId, db);
  }
  return db;
}
