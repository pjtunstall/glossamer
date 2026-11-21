import { openedLemmasForLanguage } from "@/lib/db/lookups";
import { listContextsForLemma } from "@/lib/db/contexts";
import type { LookupRow } from "@/lib/db/types";
import { collectLemmas } from "./lemmas";
import { DefineError, fetchDefine } from "./fetchDefine";
import type { LookupResult } from "./runLookup";
import {
  normaliseHeadwords,
  preferDiacriticHeadword,
} from "@/lib/text/words";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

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

export type HistoryReopenResult = LookupResult & {
  contexts: string[];
};

/**
 * Rebuild the entry view for a history row without adding a new row.
 * Opens the surface entry, then any of its lemmas that history has already
 * settled, leaving the rest as pending links.
 */
export async function reopenHistoryLookup(
  row: LookupRow,
): Promise<HistoryReopenResult> {
  try {
    if (row.status === "not_found") {
      return {
        surface: row.surface,
        status: "not_found",
        opened: [],
        pendingLemmas: [],
        lemma: null,
        contexts: [],
      };
    }

    const first = await fetchFirstHit(row.surface, row.language);
    if (!first) {
      return {
        surface: row.surface,
        status: "not_found",
        opened: [],
        pendingLemmas: [],
        lemma: null,
        contexts: [],
      };
    }

    const openedLemmas = await openedLemmasForLanguage(row.language);
    const opened: TrimmedWordResponse[] = [first];
    const pending: string[] = [];

    for (const lemma of collectLemmas(first)) {
      if (openedLemmas.has(lemma)) {
        const next = await fetchFirstHit(lemma, row.language);
        if (next) opened.push(next);
        else pending.push(lemma);
      } else {
        pending.push(lemma);
      }
    }

    // Prefer the row's settled lemma when present.
    const lemma = row.lemma;
    let contexts: string[] = [];
    if (lemma) {
      const rows = await listContextsForLemma(row.language, lemma);
      contexts = rows.map((context) => context.sentence);
    }

    return {
      surface: row.surface,
      status: "found",
      opened,
      pendingLemmas: pending,
      lemma,
      contexts,
    };
  } catch (error) {
    const message =
      error instanceof DefineError
        ? error.message
        : "Something went wrong fetching the definition.";
    return {
      surface: row.surface,
      status: "error",
      opened: [],
      pendingLemmas: [],
      lemma: null,
      errorMessage: message,
      contexts: [],
    };
  }
}
