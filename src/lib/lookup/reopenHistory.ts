import type { LibraryStore } from "@/lib/store/LibraryStore";
import type { LookupItem } from "@/lib/store/types";
import { foldForLanguage, normaliseHeadwords } from "@/lib/text/words";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import {
  chainReopenRequests,
  legacyReopenRequests,
  lookupFailureResult,
  reopenTitles,
} from "./chain";
import { DefineError, fetchDefine, type FetchDefineOptions } from "./fetchDefine";
import { collectLemmas } from "./lemmas";
import type { LookupResult } from "./runLookup";

async function fetchFirstHit(
  surface: string,
  lang: string,
  options?: FetchDefineOptions,
): Promise<TrimmedWordResponse | null> {
  for (const headword of normaliseHeadwords(surface, lang)) {
    const response = await fetchDefine(headword, lang, options);
    if (response.entries.length > 0) return response;
  }
  return null;
}

export type HistoryReopenResult = LookupResult & {
  contexts: string[];
};

/**
 * Rebuild the entry view for a saved history row without adding a row.
 * A stored chain is fetched title by title. An old row with only a lemma
 * fetches that lemma, and a direct form-of target when it is the same word.
 */
export async function reopenHistoryLookup(
  store: LibraryStore,
  row: LookupItem,
  options?: FetchDefineOptions,
): Promise<HistoryReopenResult> {
  try {
    const plan = reopenTitles(row);
    const opened: TrimmedWordResponse[] = [];

    if (plan.kind === "chain") {
      for (const title of chainReopenRequests(plan.titles)) {
        const hit = await fetchFirstHit(title, row.language, options);
        if (hit) opened.push(hit);
      }
    } else {
      const first = await fetchFirstHit(row.surface, row.language, options);
      if (first) opened.push(first);
      const extras = legacyReopenRequests({
        surfaceWord: first?.word ?? row.surface,
        lemma: row.lemma,
        directTargets: first ? collectLemmas(first, row.language) : [],
        fold: (value) => foldForLanguage(value, row.language),
      });
      for (const title of extras) {
        const hit = await fetchFirstHit(title, row.language, options);
        if (hit) opened.push(hit);
      }
    }

    if (opened.length === 0) {
      return {
        surface: row.surface,
        status: "not_found",
        opened: [],
        pendingLemmas: [],
        lemma: null,
        contexts: [],
      };
    }

    const last = opened[opened.length - 1]!;
    const openedFold = new Set(
      opened.map((page) => foldForLanguage(page.word, row.language)),
    );
    const pendingLemmas = collectLemmas(last, row.language).filter(
      (word) => !openedFold.has(foldForLanguage(word, row.language)),
    );

    const lemma = row.lemma;
    let contexts: string[] = [];
    if (lemma) {
      const res = await store.listContexts(row.language, lemma);
      if (res.ok) contexts = res.value;
    }

    return {
      surface: row.surface,
      status: "found",
      opened,
      pendingLemmas,
      lemma,
      contexts,
    };
  } catch (error) {
    const message =
      error instanceof DefineError
        ? error.message
        : "Something went wrong fetching the definition.";
    const failure = lookupFailureResult(row.surface, message);
    return {
      surface: failure.surface,
      status: failure.status,
      opened: failure.opened,
      pendingLemmas: failure.pendingLemmas,
      lemma: failure.lemma,
      errorMessage: failure.errorMessage,
      contexts: [],
    };
  }
}
