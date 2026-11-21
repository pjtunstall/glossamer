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

function createGuestDb(): GlossamerDB {
  const db = new Dexie("glossamer-guest") as GlossamerDB;

  db.version(1).stores({
    texts: "id, language, created_at",
    lookups: "id, [language+lemma], looked_up_at, language",
    contexts: "id, [language+lemma], [language+lemma+sentence]",
    definitions: "[edition+language+headword], last_accessed_at",
  });

  return db;
}

let guestDb: GlossamerDB | null = null;

/** Guest IndexedDB. (Per-user DBs come with accounts.) */
export function getDb(): GlossamerDB {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
  if (!guestDb) guestDb = createGuestDb();
  return guestDb;
}
