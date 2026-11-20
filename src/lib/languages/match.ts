import type { LanguageOption } from "./types";

/** Lowercase and strip diacritics so "Ogami" matches "Ōgami". */
export function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function tokenize(value: string): string[] {
  return fold(value)
    .split(/[^\p{L}\p{N}+]+/u)
    .filter(Boolean);
}

/**
 * Keep a language if:
 * - the code or full label starts with the query, or
 * - any label word starts with a single-token query ("gr" → Greek, Ancient Greek), or
 * - each token of a multi-word query is a prefix of successive label words
 *   ("western mari" → Western Mari).
 */
export function matchesLanguageQuery(
  language: LanguageOption,
  query: string,
): boolean {
  const needle = fold(query.trim());
  if (!needle) return true;

  const label = fold(language.label);
  const code = fold(language.code);

  if (code.startsWith(needle) || label.startsWith(needle)) return true;

  const labelWords = tokenize(language.label);
  const needleWords = tokenize(query);
  if (needleWords.length === 0) return true;

  if (needleWords.length === 1) {
    const token = needleWords[0];
    return labelWords.some((word) => word.startsWith(token));
  }

  let from = 0;
  for (const token of needleWords) {
    let found = -1;
    for (let index = from; index < labelWords.length; index += 1) {
      if (labelWords[index].startsWith(token)) {
        found = index;
        break;
      }
    }
    if (found === -1) return false;
    from = found + 1;
  }

  return true;
}

export function findExactLabelMatch(
  languages: LanguageOption[],
  query: string,
): LanguageOption | null {
  const needle = fold(query.trim());
  if (!needle) return null;

  return (
    languages.find((language) => fold(language.label) === needle) ?? null
  );
}

export function findExactCodeMatch(
  languages: LanguageOption[],
  query: string,
): LanguageOption | null {
  const needle = fold(query.trim());
  if (!needle || /\s/.test(query.trim())) return null;

  return (
    languages.find((language) => fold(language.code) === needle) ?? null
  );
}
