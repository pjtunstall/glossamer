import type { DbScope } from "@/lib/db/scope";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import { finishChain, linkOpenFailure, lookupFailureResult, stepChain } from "./chain";
import { collectLemmas } from "./lemmas";
import { DefineError, fetchDefine, type FetchDefineOptions } from "./fetchDefine";
import { normaliseHeadwords } from "@/lib/text/words";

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

async function fetchFirstHit(
  scope: DbScope,
  surface: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<TrimmedWordResponse | null> {
  for (const headword of normaliseHeadwords(surface, lang)) {
    const response = await fetchDefine(scope, headword, lang, options);
    // Keep Wiktapi's page title as `word` (history/context key). Entry
    // display prefers each sense's canonical form in DefinitionPanel.
    if (response.entries.length > 0) return response;
  }
  return null;
}

/**
 * Resolve a clicked word: fetch definition, auto-follow a single form-of/alt-of
 * chain up to FORM_OF_MAX_DEPTH, leave multiple lemmas as pending links.
 */
export async function runLookup(
  scope: DbScope,
  surface: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<LookupResult> {
  try {
    const first = await fetchFirstHit(scope, surface, lang, options);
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
    let pendingLemmas: string[] = [];
    let lemma: string | null = first.word;
    let current = first;
    let depth = 0;
    let exhausted = false;

    for (;;) {
      const lemmas = collectLemmas(current, lang);
      const step = stepChain({ lemmaCount: lemmas.length, depth });
      if (step === "settled") {
        lemma = current.word;
        pendingLemmas = [];
        break;
      }
      if (step === "links") {
        pendingLemmas = lemmas;
        lemma = null;
        break;
      }
      if (step === "depth") {
        exhausted = true;
        break;
      }

      const nextWord = lemmas[0]!;
      const next = await fetchFirstHit(scope, nextWord, lang, options);
      if (!next) {
        pendingLemmas = [nextWord];
        lemma = null;
        break;
      }

      opened.push(next);
      current = next;
      lemma = next.word;
      pendingLemmas = [];
      depth += 1;
    }

    const finished = finishChain({
      exhausted,
      lemmas: collectLemmas(current, lang),
      pendingLemmas,
      lemma,
    });

    return {
      surface,
      status: "found",
      opened,
      pendingLemmas: finished.pendingLemmas,
      lemma: finished.lemma,
    };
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
  scope: DbScope,
  current: LookupResult,
  lemmaWord: string,
  lang: string,
): Promise<LookupResult> {
  try {
    const response = await fetchFirstHit(scope, lemmaWord, lang);
    if (!response) {
      return linkOpenFailure(
        current,
        `No entry found for “${lemmaWord}”.`,
      );
    }

    const opened = [...current.opened, response];
    const nextLemmas = collectLemmas(response, lang);
    let pendingLemmas: string[] = [];
    let lemma: string | null = response.word;

    if (nextLemmas.length > 1) {
      pendingLemmas = nextLemmas;
      lemma = response.word;
    } else if (nextLemmas.length === 1) {
      // Do not auto-follow on manual link open beyond showing this entry;
      // further links stay available if this entry also points onward.
      pendingLemmas = nextLemmas;
      lemma = response.word;
    }

    return {
      surface: current.surface,
      status: "found",
      opened,
      pendingLemmas,
      lemma,
    };
  } catch (error) {
    const message =
      error instanceof DefineError
        ? error.message
        : "Something went wrong fetching the definition.";
    return linkOpenFailure(current, message);
  }
}
