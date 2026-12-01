import Dexie from "dexie";
import { MAX_CONTEXTS } from "@/lib/config";
import { contextsCapMessage, type LimitFailure } from "@/lib/limitMessages";
import { admitsRows } from "@/lib/rowCap";
import { contextId } from "@/lib/sync/contextId";
import {
  clampContextSentence,
  clampLanguage,
  clampLemma,
} from "@/lib/validateLimits";
import type { GlossamerDB } from "./schema";
import type { ContextRow } from "./types";

export async function addContextIfNew(
  db: GlossamerDB,
  input: {
    language: string;
    lemma: string;
    sentence: string;
  },
): Promise<{ ok: true } | { ok: false; error: LimitFailure }> {
  const language = clampLanguage(input.language);
  const lemma = clampLemma(input.lemma);
  const sentence = clampContextSentence(input.sentence);
  if (!sentence || !lemma || !language) return { ok: true };

  const id = contextId(language, lemma, sentence);

  return db.transaction("rw", db.contexts, db.deletions, async () => {
    const existing = await db.contexts.get(id);
    if (existing) return { ok: true as const };

    const count = await db.contexts.count();
    if (!admitsRows(count, 1, MAX_CONTEXTS)) {
      return {
        ok: false as const,
        error: { code: "contexts_cap" as const, message: contextsCapMessage() },
      };
    }

    // Clear any local tombstone from an earlier delete of this sentence.
    await db.deletions.delete(["context", id]);

    const row: ContextRow = {
      id,
      language,
      lemma,
      sentence,
      created_at: Date.now(),
      synced_at: "",
      base_rev: 0,
    };
    try {
      await db.contexts.add(row);
    } catch (error) {
      if (error instanceof Dexie.ConstraintError) return { ok: true as const };
      throw error;
    }
    return { ok: true as const };
  });
}

export async function listContextsForLemma(
  db: GlossamerDB,
  language: string,
  lemma: string,
): Promise<ContextRow[]> {
  const rows = await db.contexts
    .where("[language+lemma]")
    .equals([language, lemma])
    .toArray();
  rows.sort((a, b) => a.created_at - b.created_at);
  return rows;
}

export async function clearContexts(db: GlossamerDB): Promise<void> {
  await db.contexts.clear();
}
