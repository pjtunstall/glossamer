import Dexie, { type EntityTable, type Table } from "dexie";
import type {
  ContextRow,
  DefinitionRow,
  LookupRow,
  TextRow,
} from "./types";

export type GlossamerDB = Dexie & {
  texts: EntityTable<TextRow, "id">;
  lookups: EntityTable<LookupRow, "id">;
  contexts: EntityTable<ContextRow, "id">;
  definitions: Table<DefinitionRow, [string, string, string]>;
};

function createDb(name: string): GlossamerDB {
  const db = new Dexie(name) as GlossamerDB;

  db.version(1).stores({
    texts: "id, language, created_at",
    lookups: "id, [language+lemma], looked_up_at, language",
    contexts: "id, [language+lemma], [language+lemma+sentence]",
    definitions: "[edition+language+headword], last_accessed_at",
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

/** Guest IndexedDB (also used when logged out). */
export function getGuestDb(): GlossamerDB {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
  return getGuestDbInstance();
}

/**
 * Point subsequent {@link getDb} calls at the guest DB or a per-user DB.
 * Call when the auth session changes (before reading/writing rows).
 */
export function setDbUser(userId: string | null): void {
  activeUserId = userId;
}

/** Active IndexedDB: guest, or `glossamer-user-{id}` when logged in. */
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
