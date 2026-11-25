import { foldForLanguage } from "@/lib/text/words";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

/** Unique lemmas pointed to by form-of / alt-of across all entries. */
export function collectLemmas(
  response: TrimmedWordResponse,
  language: string,
): string[] {
  const seen = new Set<string>();
  const lemmas: string[] = [];

  for (const entry of response.entries) {
    for (const sense of entry.senses) {
      for (const ref of [...(sense.form_of ?? []), ...(sense.alt_of ?? [])]) {
        const word = ref.word.trim();
        if (!word) continue;
        const key = foldForLanguage(word, language);
        if (seen.has(key)) continue;
        seen.add(key);
        lemmas.push(word);
      }
    }
  }

  return lemmas;
}

export function isFormOfSense(tags: string[] | undefined): boolean {
  if (!tags) return false;
  return tags.includes("form-of") || tags.includes("alt-of");
}
