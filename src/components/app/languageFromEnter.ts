import {
  findExactCodeMatch,
  findExactLabelMatch,
} from "@/lib/languages/match";
import type { LanguageOption } from "@/lib/languages/types";

/**
 * Language chosen by Enter in the picker.
 * An exact label wins, then the highlighted row, then a lone match, then an exact code.
 */
export function languageFromEnter(
  languages: LanguageOption[] | null,
  matches: LanguageOption[],
  activeIndex: number,
  query: string,
): LanguageOption | null {
  if (languages) {
    const byLabel = findExactLabelMatch(languages, query);
    if (byLabel) return byLabel;
  }

  const highlighted = matches[activeIndex] ?? null;
  if (highlighted) return highlighted;

  if (matches.length === 1) return matches[0] ?? null;

  if (languages) return findExactCodeMatch(languages, query);

  return null;
}
