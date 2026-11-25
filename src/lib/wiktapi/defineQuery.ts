import { charLength } from "@/lib/charLength";
import { MAX_LANGUAGE_CHARS, MAX_LEMMA_CHARS } from "@/lib/config";
import { isAnyLanguage } from "@/lib/languages/types";

/** 400 message, or null when the query may call Wiktapi. */
export function defineQueryError(word: string, langParam: string): string | null {
  if (!word) return "Query param `word` is required.";
  if (charLength(word) > MAX_LEMMA_CHARS) {
    return "That word is too long to look up.";
  }
  if (
    langParam &&
    !isAnyLanguage(langParam) &&
    charLength(langParam) > MAX_LANGUAGE_CHARS
  ) {
    return "That language code is too long.";
  }
  return null;
}
