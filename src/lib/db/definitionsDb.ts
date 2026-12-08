import Dexie, { type Table } from "dexie";
import {
  BYTES_PER_MB,
  DEFINITION_SCHEMA_VERSION,
  DEFINITIONS_MAX_MB,
  EDITION,
} from "@/lib/config";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

export type CachedDefinitionRow = {
  edition: string;
  language: string;
  headword: string;
  entry: TrimmedWordResponse;
  fetched_at: number;
  last_accessed_at: number;
  schema_version: number;
};

export type DefinitionsTableLike = {
  get(key: [string, string, string]): Promise<CachedDefinitionRow | undefined>;
  put(row: CachedDefinitionRow): Promise<unknown>;
  update(
    key: [string, string, string],
    changes: Partial<CachedDefinitionRow>,
  ): Promise<unknown>;
  delete(key: [string, string, string]): Promise<unknown>;
  clear(): Promise<void>;
  orderBy(index: "last_accessed_at"): {
    toArray(): Promise<CachedDefinitionRow[]>;
  };
};

export type DefinitionsDB = Dexie & {
  definitions: Table<CachedDefinitionRow, [string, string, string]>;
};

export const DEFINITIONS_DB_NAME = "glossamer-definitions";

function createDefinitionsDb(name = DEFINITIONS_DB_NAME): DefinitionsDB {
  const db = new Dexie(name) as DefinitionsDB;
  db.version(1).stores({
    definitions: "[edition+language+headword], last_accessed_at",
  });
  return db;
}

let sharedDb: DefinitionsDB | null = null;

/**
 * Shared local IndexedDB cache for public Wiktionary definitions.
 * Decoupled from user identity (holds no personal data) so both guest
 * and signed-in sessions share the 100 MB LRU cache.
 */
export function getDefinitionsDb(): DefinitionsDB {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
  if (!sharedDb) sharedDb = createDefinitionsDb();
  return sharedDb;
}

function entryBytes(entry: TrimmedWordResponse): number {
  return JSON.stringify(entry).length * 2;
}

export async function getCachedDefinition(
  language: string,
  headword: string,
  table: DefinitionsTableLike = getDefinitionsDb().definitions,
): Promise<TrimmedWordResponse | null> {
  const key: [string, string, string] = [EDITION, language, headword];
  const row = await table.get(key);
  if (!row) return null;
  if (row.schema_version !== DEFINITION_SCHEMA_VERSION) {
    await table.delete(key);
    return null;
  }

  await table.update(key, { last_accessed_at: Temporal.Now.instant().epochMilliseconds });
  return row.entry;
}

export async function putCachedDefinition(
  language: string,
  entry: TrimmedWordResponse,
  requestedHeadword?: string,
  options?: {
    table?: DefinitionsTableLike;
    maxBytes?: number;
    now?: number;
  },
): Promise<void> {
  const table = options?.table ?? getDefinitionsDb().definitions;
  const maxBytes = options?.maxBytes ?? DEFINITIONS_MAX_MB * BYTES_PER_MB;
  const now = options?.now ?? Temporal.Now.instant().epochMilliseconds;

  const headwords = [entry.word];
  if (requestedHeadword && requestedHeadword !== entry.word) {
    headwords.push(requestedHeadword);
  }
  for (const headword of headwords) {
    const row: CachedDefinitionRow = {
      edition: EDITION,
      language,
      headword,
      entry,
      fetched_at: now,
      last_accessed_at: now,
      schema_version: DEFINITION_SCHEMA_VERSION,
    };
    await table.put(row);
  }
  await evictDefinitionsIfNeeded(table, maxBytes);
}

async function evictDefinitionsIfNeeded(
  table: DefinitionsTableLike,
  maxBytes: number,
): Promise<void> {
  const rows = await table.orderBy("last_accessed_at").toArray();
  let total = 0;
  for (const row of rows) total += entryBytes(row.entry);
  if (total <= maxBytes) return;

  for (const row of rows) {
    if (total <= maxBytes) break;
    await table.delete([row.edition, row.language, row.headword]);
    total -= entryBytes(row.entry);
  }
}

export async function clearCachedDefinitions(
  table: DefinitionsTableLike = getDefinitionsDb().definitions,
): Promise<void> {
  await table.clear();
}
