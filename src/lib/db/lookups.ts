import { EDITION } from "@/lib/config";
import { getDb } from "./schema";
import type { LookupRow } from "./types";

export async function addLookup(input: {
  language: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
}): Promise<LookupRow> {
  const row: LookupRow = {
    id: crypto.randomUUID(),
    language: input.language,
    edition: EDITION,
    surface: input.surface,
    sentence: input.sentence,
    lemma: input.lemma,
    status: input.status,
    looked_up_at: Date.now(),
    synced_at: "",
  };
  await getDb().lookups.put(row);
  return row;
}

export async function listLookupsForLanguage(
  language: string,
): Promise<LookupRow[]> {
  const rows = await getDb()
    .lookups.where("language")
    .equals(language)
    .toArray();
  rows.sort((a, b) => b.looked_up_at - a.looked_up_at);
  return rows;
}

/** Lemma strings that appear as a settled lemma in this language's history. */
export async function openedLemmasForLanguage(
  language: string,
): Promise<Set<string>> {
  const rows = await getDb()
    .lookups.where("language")
    .equals(language)
    .toArray();
  const lemmas = new Set<string>();
  for (const row of rows) {
    if (row.lemma) lemmas.add(row.lemma);
  }
  return lemmas;
}

export async function deleteLookup(id: string): Promise<void> {
  await getDb().lookups.delete(id);
}

export async function clearLookups(): Promise<void> {
  await getDb().lookups.clear();
}
