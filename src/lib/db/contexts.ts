import {
  clampContextSentence,
  clampLanguage,
  clampLemma,
} from "@/lib/validateLimits";
import { getDb } from "./schema";
import type { ContextRow } from "./types";

export async function addContextIfNew(input: {
  language: string;
  lemma: string;
  sentence: string;
}): Promise<void> {
  const language = clampLanguage(input.language);
  const lemma = clampLemma(input.lemma);
  const sentence = clampContextSentence(input.sentence);
  if (!sentence || !lemma || !language) return;

  const existing = await getDb()
    .contexts.where("[language+lemma+sentence]")
    .equals([language, lemma, sentence])
    .first();
  if (existing) return;

  const row: ContextRow = {
    id: crypto.randomUUID(),
    language,
    lemma,
    sentence,
    created_at: Date.now(),
    synced_at: "",
  };
  await getDb().contexts.put(row);
}

export async function listContextsForLemma(
  language: string,
  lemma: string,
): Promise<ContextRow[]> {
  const rows = await getDb()
    .contexts.where("[language+lemma]")
    .equals([language, lemma])
    .toArray();
  rows.sort((a, b) => a.created_at - b.created_at);
  return rows;
}

export async function clearContexts(): Promise<void> {
  await getDb().contexts.clear();
}
