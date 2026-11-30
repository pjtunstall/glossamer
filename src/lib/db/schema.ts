import Dexie, { type EntityTable, type Table } from "dexie";
import { bumpEpoch, noteSignedOut } from "@/lib/sync/epoch";
import { canonicalContexts } from "@/lib/sync/contextRules";
import type {
  ContextRow,
  DefinitionRow,
  DeletionRow,
  LookupRow,
  TextRow,
} from "./types";

export type GlossamerDB = Dexie & {
  texts: EntityTable<TextRow, "id">;
  lookups: EntityTable<LookupRow, "id">;
  contexts: EntityTable<ContextRow, "id">;
  definitions: Table<DefinitionRow, [string, string, string]>;
  deletions: Table<DeletionRow, [string, string]>;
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
