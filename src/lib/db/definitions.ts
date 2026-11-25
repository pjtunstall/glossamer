import {
  DEFINITION_SCHEMA_VERSION,
  DEFINITIONS_MAX_MB,
  EDITION,
} from "@/lib/config";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import type { GlossamerDB } from "./schema";
import type { DefinitionRow } from "./types";

const BYTES_PER_MB = 1024 * 1024;

function entryBytes(entry: TrimmedWordResponse): number {
  return JSON.stringify(entry).length * 2;
}

export async function getDefinition(
  db: GlossamerDB,
  language: string,
  headword: string,
): Promise<TrimmedWordResponse | null> {
  const row = await db.definitions.get([EDITION, language, headword]);
  if (!row) return null;
  if (row.schema_version !== DEFINITION_SCHEMA_VERSION) {
    await db.definitions.delete([EDITION, language, headword]);
    return null;
  }

  await db.definitions.update([EDITION, language, headword], {
    last_accessed_at: Date.now(),
  });
  return row.entry;
}

export async function putDefinition(
  db: GlossamerDB,
  language: string,
  entry: TrimmedWordResponse,
  requestedHeadword?: string,
): Promise<void> {
  const now = Date.now();
  const headwords = [entry.word];
  if (requestedHeadword && requestedHeadword !== entry.word) {
    headwords.push(requestedHeadword);
  }
  for (const headword of headwords) {
    const row: DefinitionRow = {
      edition: EDITION,
      language,
      headword,
      entry,
      fetched_at: now,
      last_accessed_at: now,
      schema_version: DEFINITION_SCHEMA_VERSION,
    };
    await db.definitions.put(row);
  }
  await evictDefinitionsIfNeeded(db);
}

async function evictDefinitionsIfNeeded(db: GlossamerDB): Promise<void> {
  const maxBytes = DEFINITIONS_MAX_MB * BYTES_PER_MB;
  const rows = await db.definitions.orderBy("last_accessed_at").toArray();

  let total = 0;
  for (const row of rows) total += entryBytes(row.entry);
  if (total <= maxBytes) return;

  for (const row of rows) {
    if (total <= maxBytes) break;
    await db.definitions.delete([row.edition, row.language, row.headword]);
    total -= entryBytes(row.entry);
  }
}

export async function clearDefinitions(db: GlossamerDB): Promise<void> {
  await db.definitions.clear();
}
