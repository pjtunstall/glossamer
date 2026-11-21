import { getDb } from "./schema";
import type { ContextRow } from "./types";

export async function addContextIfNew(input: {
  language: string;
  lemma: string;
  sentence: string;
}): Promise<void> {
  const sentence = input.sentence.trim();
  if (!sentence || !input.lemma) return;

  const existing = await getDb()
    .contexts.where("[language+lemma+sentence]")
    .equals([input.language, input.lemma, sentence])
    .first();
  if (existing) return;

  const row: ContextRow = {
    id: crypto.randomUUID(),
    language: input.language,
    lemma: input.lemma,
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
