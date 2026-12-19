import { FORM_OF_MAX_DEPTH } from "@/lib/config";
import { clampLemma } from "@/lib/validateLimits";

export const MAX_LOOKUP_CHAIN = 12;

export function clampLookupChain(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const chain: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const word = clampLemma(item.trim());
    if (!word) continue;
    chain.push(word);
    if (chain.length >= MAX_LOOKUP_CHAIN) break;
  }
  return chain;
}

export type ChainStep = "follow" | "links" | "settled" | "depth";

export type ChainDecision =
  | { kind: "follow"; nextWord: string }
  | { kind: "stop"; pendingLemmas: string[]; lemma: string | null };

/** How the single-target walk treats the page just opened. */
export function stepChain(input: {
  lemmaCount: number;
  depth: number;
  maxDepth?: number;
}): ChainStep {
  const maxDepth = input.maxDepth ?? FORM_OF_MAX_DEPTH;
  if (input.depth >= maxDepth) return "depth";
  if (input.lemmaCount === 0) return "settled";
  if (input.lemmaCount > 1) return "links";
  return "follow";
}

/**
 * Decide the next walk step from the page just opened.
 * A follow names the one target to fetch. Any other step stops the walk.
 */
export function decideChainPage(input: {
  word: string;
  lemmas: string[];
  depth: number;
  maxDepth?: number;
}): ChainDecision {
  const step = stepChain({
    lemmaCount: input.lemmas.length,
    depth: input.depth,
    maxDepth: input.maxDepth,
  });
  if (step === "follow") {
    return { kind: "follow", nextWord: input.lemmas[0]! };
  }
  if (step === "links") {
    return { kind: "stop", pendingLemmas: input.lemmas, lemma: null };
  }
  if (step === "settled") {
    return { kind: "stop", pendingLemmas: [], lemma: input.word };
  }
  const finished = finishChain({
    exhausted: true,
    lemmas: input.lemmas,
    pendingLemmas: [],
    lemma: input.word,
  });
  return {
    kind: "stop",
    pendingLemmas: finished.pendingLemmas,
    lemma: finished.lemma,
  };
}

/**
 * After the walk stops, a depth cap with one further target leaves that
 * target as a link. The lemma stays the last page opened.
 */
export function finishChain(input: {
  exhausted: boolean;
  lemmas: string[];
  pendingLemmas: string[];
  lemma: string | null;
}): { pendingLemmas: string[]; lemma: string | null } {
  if (!input.exhausted || input.pendingLemmas.length > 0) {
    return { pendingLemmas: input.pendingLemmas, lemma: input.lemma };
  }
  if (input.lemmas.length === 0) {
    return { pendingLemmas: [], lemma: input.lemma };
  }
  return { pendingLemmas: input.lemmas, lemma: input.lemma };
}

export type ChainPage = {
  word: string;
  lemmas: string[];
};

/**
 * Pages are in fetch order. `pages[0]` is the surface. Each later page is
 * the single target of the page before it.
 */
export function walkFormOfChain(
  pages: readonly ChainPage[],
  maxDepth = FORM_OF_MAX_DEPTH,
): { opened: string[]; pendingLemmas: string[]; lemma: string | null } {
  if (pages.length === 0) {
    return { opened: [], pendingLemmas: [], lemma: null };
  }

  const opened = [pages[0]!.word];
  let current = pages[0]!;
  let depth = 0;
  let nextIndex = 1;

  for (;;) {
    const decision = decideChainPage({
      word: current.word,
      lemmas: current.lemmas,
      depth,
      maxDepth,
    });
    if (decision.kind === "stop") {
      return {
        opened,
        pendingLemmas: decision.pendingLemmas,
        lemma: decision.lemma,
      };
    }

    const next = pages[nextIndex];
    if (!next) {
      return {
        opened,
        pendingLemmas: [decision.nextWord],
        lemma: null,
      };
    }
    opened.push(next.word);
    current = next;
    depth += 1;
    nextIndex += 1;
  }
}

export function reopenTitles(row: {
  chain?: string[] | null;
}): { kind: "chain"; titles: string[] } | { kind: "legacy" } {
  if (row.chain && row.chain.length > 0) {
    return { kind: "chain", titles: [...row.chain] };
  }
  // Legacy support: a row with no chain comes from an earlier version.
  // A reader of the current app can skip this branch.
  return { kind: "legacy" };
}

/**
 * Old rows have no chain. Fetch the stored lemma, and a direct form-of
 * target only when it is that lemma under the text language's case fold.
 *
 * Legacy support: this path is for a history row saved before chains existed.
 * A reader of the current app can skip this function.
 */
export function legacyReopenRequests(input: {
  surfaceWord: string;
  lemma: string | null;
  directTargets: readonly string[];
  fold: (value: string) => string;
}): string[] {
  if (!input.lemma) return [];
  const lemmaFold = input.fold(input.lemma);
  const titles: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const key = input.fold(value);
    if (seen.has(key)) return;
    seen.add(key);
    titles.push(value);
  };
  for (const target of input.directTargets) {
    if (input.fold(target) === lemmaFold) add(target);
  }
  if (input.fold(input.surfaceWord) !== lemmaFold) add(input.lemma);
  return titles;
}

/** A timed-out define is an error with nothing opened and no follow-up fetch. */
export function lookupFailureResult(surface: string, message: string): {
  surface: string;
  status: "error";
  opened: [];
  pendingLemmas: [];
  lemma: null;
  errorMessage: string;
} {
  return {
    surface,
    status: "error",
    opened: [],
    pendingLemmas: [],
    lemma: null,
    errorMessage: message,
  };
}

export function linkOpenFailure<T extends { opened: unknown[]; status: string }>(
  current: T,
  message: string,
): T & { linkError: string } {
  return { ...current, linkError: message };
}
