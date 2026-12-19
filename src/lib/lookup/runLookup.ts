import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import {
  decideChainPage,
  linkOpenFailure,
  lookupFailureResult,
} from "./chain";
import {
  DefineError,
  fetchFirstHit,
  type FetchDefineOptions,
} from "./fetchDefine";
import { collectLemmas } from "./lemmas";

export type LookupStatus = "found" | "not_found" | "error";

export type LookupResult = {
  surface: string;
  status: LookupStatus;
  /** Entries to show, in open order (surface first, then auto-followed lemmas). */
  opened: TrimmedWordResponse[];
  /**
   * Lemmas to offer as links when the last opened entry points to several
   * (or when auto-follow stopped with multiple options).
   */
  pendingLemmas: string[];
  /** Settled lemma when auto-follow reaches a single end point; else null. */
  lemma: string | null;
  errorMessage?: string;
  /** A link failed. The entries already open stay on screen. */
  linkError?: string;
  /** Saved context sentences for the settled lemma (history reopen). */
  contexts?: string[];
};

/**
 * Resolve a clicked word: fetch definition, auto-follow a single form-of/alt-of
 * chain up to FORM_OF_MAX_DEPTH, leave multiple lemmas as pending links.
 */
export async function runLookup(
  surface: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<LookupResult> {
  try {
    const first = await fetchFirstHit(surface, lang, options);
    if (!first) {
      return {
        surface,
        status: "not_found",
        opened: [],
        pendingLemmas: [],
        lemma: null,
      };
    }

    const opened: TrimmedWordResponse[] = [first];
    let current = first;
    let depth = 0;

    for (;;) {
      const decision = decideChainPage({
        word: current.word,
        lemmas: collectLemmas(current, lang),
        depth,
      });
      if (decision.kind === "stop") {
        return {
          surface,
          status: "found",
          opened,
          pendingLemmas: decision.pendingLemmas,
          lemma: decision.lemma,
        };
      }

      const next = await fetchFirstHit(decision.nextWord, lang, options);
      if (!next) {
        return {
          surface,
          status: "found",
          opened,
          pendingLemmas: [decision.nextWord],
          lemma: null,
        };
      }

      opened.push(next);
      current = next;
      depth += 1;
    }
  } catch (error) {
    const message =
      error instanceof DefineError
        ? error.message
        : "Something went wrong fetching the definition.";
    const failure = lookupFailureResult(surface, message);
    return {
      surface: failure.surface,
      status: failure.status,
      opened: failure.opened,
      pendingLemmas: failure.pendingLemmas,
      lemma: failure.lemma,
      errorMessage: failure.errorMessage,
    };
  }
}

/** Open one pending lemma link and append it to the current lookup. */
export async function openLemmaLink(
  current: LookupResult,
  lemmaWord: string,
  lang: string,
): Promise<LookupResult> {
  try {
    const response = await fetchFirstHit(lemmaWord, lang);
    if (!response) {
      return linkOpenFailure(current, `No entry found for “${lemmaWord}”.`);
    }

    const opened = [...current.opened, response];
    // A manual link open shows this page and leaves any further targets as
    // links. The walk does not follow them on its own.
    return {
      surface: current.surface,
      status: "found",
      opened,
      pendingLemmas: collectLemmas(response, lang),
      lemma: response.word,
    };
  } catch (error) {
    const message =
      error instanceof DefineError
        ? error.message
        : "Something went wrong fetching the definition.";
    return linkOpenFailure(current, message);
  }
}
