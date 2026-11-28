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
  let pendingLemmas: string[] = [];
  let lemma: string | null = current.word;
  let depth = 0;
  let nextIndex = 1;
  let exhausted = false;

  for (;;) {
    const step = stepChain({ lemmaCount: current.lemmas.length, depth, maxDepth });
    if (step === "settled") {
      lemma = current.word;
      pendingLemmas = [];
      break;
    }
    if (step === "links") {
      pendingLemmas = current.lemmas;
      lemma = null;
      break;
    }
    if (step === "depth") {
      exhausted = true;
      break;
    }

    const next = pages[nextIndex];
    if (!next) {
      pendingLemmas = [current.lemmas[0]!];
      lemma = null;
      break;
    }
    opened.push(next.word);
    current = next;
    lemma = next.word;
    pendingLemmas = [];
    depth += 1;
    nextIndex += 1;
  }

  const finished = finishChain({
    exhausted,
    lemmas: current.lemmas,
    pendingLemmas,
    lemma,
  });
  return { opened, pendingLemmas: finished.pendingLemmas, lemma: finished.lemma };
}

export function reopenTitles(row: {
  chain?: string[] | null;
}): { kind: "chain"; titles: string[] } | { kind: "legacy" } {
  if (row.chain && row.chain.length > 0) {
    return { kind: "chain", titles: [...row.chain] };
  }
  return { kind: "legacy" };
}

/** Titles a chain reopen must request, in stored order. */
export function chainReopenRequests(chain: readonly string[]): string[] {
  return [...chain];
}

/**
 * Old rows have no chain. Fetch the stored lemma, and a direct form-of
 * target only when it is that lemma under the text language's case fold.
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

export type MissOutcome = "found" | "not_found" | "error";

/**
 * A history click on a miss updates that row when the word is now found.
 * A repeated miss does not add a row. An error does not write.
 */
export function resolveHistoryMiss(
  row: { status: "found" | "not_found"; synced: boolean },
  outcome: MissOutcome,
): "promote-synced" | "promote-unsynced" | "keep" | "show-error" {
  if (outcome === "error") return "show-error";
  if (row.status !== "not_found" || outcome === "not_found") return "keep";
  return row.synced ? "promote-synced" : "promote-unsynced";
}

/** Empty definitions are not kept in the session cache. */
export function storeDefineInSession(entryCount: number): boolean {
  return entryCount > 0;
}

export function readSessionCache(bypass: boolean): boolean {
  return !bypass;
}

/** A timed-out define is an error with nothing opened and no follow-up fetch. */
export function lookupFailureResult(surface: string, message: string): {
  surface: string;
  status: "error";
  opened: [];
  pendingLemmas: [];
  lemma: null;
  errorMessage: string;
  writeSessionCache: false;
  scheduleRetry: false;
} {
  return {
    surface,
    status: "error",
    opened: [],
    pendingLemmas: [],
    lemma: null,
    errorMessage: message,
    writeSessionCache: false,
    scheduleRetry: false,
  };
}

export function linkOpenFailure<T extends { opened: unknown[]; status: string }>(
  current: T,
  message: string,
): T & { linkError: string } {
  return { ...current, linkError: message };
}
