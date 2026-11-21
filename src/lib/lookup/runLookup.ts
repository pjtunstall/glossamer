import { FORM_OF_MAX_DEPTH } from "@/lib/config";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import { collectLemmas } from "./lemmas";
import { DefineError, fetchDefine } from "./fetchDefine";
import {
  normaliseHeadwords,
  preferDiacriticHeadword,
} from "@/lib/text/words";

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
  /** Saved context sentences for the settled lemma (history reopen). */
  contexts?: string[];
};

async function fetchFirstHit(
  surface: string,
  lang: string,
): Promise<TrimmedWordResponse | null> {
  for (const headword of normaliseHeadwords(surface, lang)) {
    const response = await fetchDefine(headword, lang);
    if (response.entries.length > 0) {
      const word = preferDiacriticHeadword(surface, response.word, lang);
      return word === response.word ? response : { ...response, word };
    }
  }
  return null;
}

/**
 * Resolve a clicked word: fetch definition, auto-follow a single form-of/alt-of
 * chain up to FORM_OF_MAX_DEPTH, leave multiple lemmas as pending links.
 */
export async function runLookup(
  surface: string,
  lang: string,
): Promise<LookupResult> {
  try {
    const first = await fetchFirstHit(surface, lang);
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

    for (let depth = 0; depth < FORM_OF_MAX_DEPTH; depth += 1) {
      const lemmas = collectLemmas(current);
      if (lemmas.length === 0) {
        lemma = current.word;
        pendingLemmas = [];
        break;
      }
      if (lemmas.length > 1) {
        pendingLemmas = lemmas;
        lemma = null;
        break;
      }

      const nextWord = lemmas[0]!;
      const next = await fetchFirstHit(nextWord, lang);
      if (!next) {
        pendingLemmas = [nextWord];
        lemma = null;
        break;
      }

      opened.push(next);
      current = next;
      lemma = next.word;
      pendingLemmas = [];
    }

    if (pendingLemmas.length === 0 && collectLemmas(current).length === 0) {
      lemma = current.word;
    }

    return {
      surface,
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
    return {
      surface,
      status: "error",
      opened: [],
      pendingLemmas: [],
      lemma: null,
      errorMessage: message,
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
      return {
        ...current,
        status: "error",
        errorMessage: `No entry found for “${lemmaWord}”.`,
      };
    }

    const opened = [...current.opened, response];
    const nextLemmas = collectLemmas(response);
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
    return {
      ...current,
      status: "error",
      errorMessage: message,
    };
  }
}
