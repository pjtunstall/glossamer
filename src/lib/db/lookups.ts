import { EDITION, MAX_LOOKUPS } from "@/lib/config";
import { lookupsCapMessage, type LimitFailure } from "@/lib/limitMessages";
import { admitsRows } from "@/lib/rowCap";
import { orphanedContextIds } from "@/lib/sync/contextRules";
import {
  clampEdition,
  clampLanguage,
  clampLemma,
  clampLookupSentence,
  clampSurface,
} from "@/lib/validateLimits";
import type { GlossamerDB } from "./schema";
import type { LookupRow } from "./types";

export async function addLookup(
  db: GlossamerDB,
  input: {
  language: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
  chain?: string[];
}): Promise<{ ok: true; row: LookupRow } | { ok: false; error: LimitFailure }> {
  return db.transaction("rw", db.lookups, async () => {
    const count = await db.lookups.count();
    if (!admitsRows(count, 1, MAX_LOOKUPS)) {
      return {
        ok: false as const,
        error: { code: "lookups_cap" as const, message: lookupsCapMessage() },
      };
    }
    const row: LookupRow = {
      id: crypto.randomUUID(),
      language: clampLanguage(input.language),
      edition: clampEdition(EDITION),
      surface: clampSurface(input.surface),
      sentence: clampLookupSentence(input.sentence),
      lemma: input.lemma ? clampLemma(input.lemma) : null,
      status: input.status,
      looked_up_at: Date.now(),
      synced_at: "",
      ...(input.chain && input.chain.length > 0 ? { chain: input.chain } : {}),
    };
    await db.lookups.add(row);
    return { ok: true as const, row };
  });
}

export async function listLookupsForLanguage(
  db: GlossamerDB,
  language: string,
): Promise<LookupRow[]> {
  const rows = await db.lookups.where("language").equals(language).toArray();
  rows.sort((a, b) => b.looked_up_at - a.looked_up_at);
  return rows;
}

/** Lemma strings that appear as a settled lemma in this language's history. */
export async function openedLemmasForLanguage(
  db: GlossamerDB,
  language: string,
): Promise<Set<string>> {
  const rows = await db.lookups.where("language").equals(language).toArray();
  const lemmas = new Set<string>();
  for (const row of rows) {
    if (row.lemma) lemmas.add(row.lemma);
  }
  return lemmas;
}

/**
 * A stored miss was looked up again and found. The same id becomes found.
 * A row the server already has is marked for a lookup update. A row that
 * has never been synced stays a create, now with the found fields.
 */
export async function promoteNotFoundLookup(
  db: GlossamerDB,
  id: string,
  next: { lemma: string | null; chain: string[] },
): Promise<boolean> {
  return db.transaction("rw", db.lookups, async () => {
    const row = await db.lookups.get(id);
    if (!row || row.status !== "not_found") return false;
    const wasSynced = Boolean(row.synced_at);
    const updated: LookupRow = {
      ...row,
      status: "found",
      lemma: next.lemma ? clampLemma(next.lemma) : null,
      chain: next.chain,
      synced_at: wasSynced ? "" : row.synced_at,
    };
    if (wasSynced) updated.found_dirty = true;
    else delete updated.found_dirty;
    await db.lookups.put(updated);
    return true;
  });
}

export async function deleteLookup(db: GlossamerDB, id: string): Promise<void> {
  await db.transaction("rw", db.lookups, db.contexts, db.deletions, async () => {
    const lookups = await db.lookups.toArray();
    const contexts = await db.contexts.toArray();
    const orphanIds = orphanedContextIds(
      lookups.map((row) => ({
        id: row.id,
        language: row.language,
        lemma: row.lemma,
        sentence: row.sentence,
      })),
      contexts.map((row) => ({
        id: row.id,
        language: row.language,
        lemma: row.lemma,
        sentence: row.sentence,
        createdAt: row.created_at,
      })),
      id,
    );
    const deletedAt = Date.now();
    await db.lookups.delete(id);
    await db.deletions.put({
      kind: "lookup",
      id,
      deleted_at: deletedAt,
      synced_at: "",
    });
    for (const contextId of orphanIds) {
      await db.contexts.delete(contextId);
      await db.deletions.put({
        kind: "context",
        id: contextId,
        deleted_at: deletedAt,
        synced_at: "",
      });
    }
  });
}

export async function clearLookups(db: GlossamerDB): Promise<void> {
  await db.lookups.clear();
}
