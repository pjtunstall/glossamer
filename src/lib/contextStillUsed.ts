import { clampContextSentence } from "@/lib/validateLimits";

/**
 * True when a remaining lookup still names this clamped context sentence.
 * Callers pass the sentences of the other lookups for the same language
 * and lemma.
 */
export function contextSentenceStillUsed(
  remainingSentences: readonly string[],
  ctxSentence: string,
): boolean {
  return remainingSentences.some(
    (sentence) => clampContextSentence(sentence) === ctxSentence,
  );
}
