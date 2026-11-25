"use client";

import { addContextIfNew, listContextsForLemma } from "@/lib/db/contexts";
import {
  addLookup,
  deleteLookup,
  listLookupsForLanguage,
  promoteNotFoundLookup,
} from "@/lib/db/lookups";
import { captureScope, scopeWritable, type DbScope } from "@/lib/db/scope";
import type { LookupRow } from "@/lib/db/types";
import { requestPersistentStorage } from "@/lib/storagePersist";
import { syncAcceptsNewWork } from "@/lib/sync/epoch";
import { contextSentenceForOffset } from "@/lib/text/contextSentence";
import type { Page } from "@/lib/text/paginate";
import {
  openLemmaLink,
  runLookup,
  type LookupResult,
} from "@/lib/lookup/runLookup";
import { reopenHistoryLookup } from "@/lib/lookup/reopenHistory";
import { getActiveUserId } from "@/lib/db/schema";
import type { TextRow } from "@/lib/db/types";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

type LookupRequest = {
  scope: DbScope;
  textId: string;
  requestId: number;
};

type UseLookupOptions = {
  activeText: TextRow | null;
  activeId: string | null;
  activeIdRef: RefObject<string | null>;
  currentPage: Page | null;
  performSync: (quiet?: boolean) => Promise<void>;
  releaseParkedNote: (db: DbScope["db"]) => Promise<void>;
  setStorageNote: (message: string | null) => void;
  setDefsOpen: Dispatch<SetStateAction<boolean>>;
  setShowWordSearch: Dispatch<SetStateAction<boolean>>;
};

export function useLookup({
  activeText,
  activeId,
  activeIdRef,
  currentPage,
  performSync,
  releaseParkedNote,
  setStorageNote,
  setDefsOpen,
  setShowWordSearch,
}: UseLookupOptions) {
  const lookupRequestRef = useRef(0);
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  /** Kept while the history list is open so ← Previous can restore it. */
  const [stashedLookup, setStashedLookup] = useState<LookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lastClicked, setLastClicked] = useState<string | null>(null);
  const [lastSentence, setLastSentence] = useState("");
  const [tryAlternativeSeed, setTryAlternativeSeed] = useState<string | null>(
    null,
  );
  const [history, setHistory] = useState<LookupRow[]>([]);
  const [seenActiveId, setSeenActiveId] = useState(activeId);
  if (activeId !== seenActiveId) {
    setSeenActiveId(activeId);
    // Cleared before paint. The generation bump is the layout effect below:
    // react-hooks/refs rejects writing the ref during this render.
    setLookupLoading(false);
    setLookup(null);
    setStashedLookup(null);
    setLastClicked(null);
    setLastSentence("");
    setTryAlternativeSeed(null);
    setShowWordSearch(false);
  }

  useLayoutEffect(() => {
    lookupRequestRef.current += 1;
  }, [activeId]);

  function beginLookup(textId: string): LookupRequest {
    lookupRequestRef.current += 1;
    return {
      scope: captureScope(),
      textId,
      requestId: lookupRequestRef.current,
    };
  }

  function lookupIsCurrent(request: {
    textId: string;
    requestId: number;
  }): boolean {
    return (
      lookupRequestRef.current === request.requestId &&
      activeIdRef.current === request.textId
    );
  }

  async function recordLookup(
    scope: DbScope,
    input: {
      language: string;
      surface: string;
      sentence: string;
      lemma: string | null;
      status: "found" | "not_found";
      chain?: string[];
    },
  ): Promise<string[]> {
    try {
      const saved = await addLookup(scope.db, input);
      if (!saved.ok) {
        setStorageNote(saved.error.message);
        return [];
      }
      if (input.status === "found" && input.lemma) {
        const context = await addContextIfNew(scope.db, {
          language: input.language,
          lemma: input.lemma,
          sentence: input.sentence,
        });
        if (!context.ok) setStorageNote(context.error.message);
      }
      await requestPersistentStorage();
      if (
        scope.userId &&
        scope.userId === getActiveUserId() &&
        syncAcceptsNewWork()
      ) {
        void performSync(true);
      }
      if (!input.lemma) return [];
      const rows = await listContextsForLemma(
        scope.db,
        input.language,
        input.lemma,
      );
      return rows.map((row) => row.sentence);
    } catch {
      // Storage failure shouldn’t block the definition view.
      return [];
    }
  }

  async function settleLookup(
    request: LookupRequest,
    input: {
      language: string;
      surface: string;
      sentence: string;
      result: LookupResult;
      displaySurface?: string;
    },
  ): Promise<void> {
    if (input.result.status === "error") {
      if (!lookupIsCurrent(request)) return;
      setLookupLoading(false);
      setLookup(
        input.displaySurface
          ? { ...input.result, surface: input.displaySurface }
          : input.result,
      );
      return;
    }

    let contexts: string[] = [];
    if (scopeWritable(request.scope)) {
      contexts = await recordLookup(request.scope, {
        language: input.language,
        surface: input.surface,
        sentence: input.sentence,
        lemma: input.result.lemma,
        status: input.result.status === "found" ? "found" : "not_found",
        chain:
          input.result.status === "found"
            ? input.result.opened.map((entry) => entry.word)
            : undefined,
      });
    }
    if (!lookupIsCurrent(request)) return;
    setLookupLoading(false);
    setLookup({
      ...input.result,
      contexts,
      ...(input.displaySurface ? { surface: input.displaySurface } : {}),
    });
  }

  async function handleWordClick(word: string, startInPage: number) {
    if (!activeText || !currentPage) return;
    const absolute = currentPage.start + startInPage;
    const sentence = contextSentenceForOffset(
      activeText.content,
      activeText.language,
      absolute,
      word.length,
    );

    setDefsOpen(true);
    setShowWordSearch(false);
    setLastClicked(word);
    setLastSentence(sentence);
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const request = beginLookup(activeText.id);
    const result = await runLookup(request.scope, word, activeText.language);
    await settleLookup(request, {
      language: activeText.language,
      surface: word,
      sentence,
      result,
    });
  }

  async function handleOpenLemma(word: string) {
    if (!activeText || !lookup) return;
    setLookupLoading(true);
    const request = beginLookup(activeText.id);
    const surface = lookup.surface;
    const sentence = lastSentence;
    const result = await openLemmaLink(
      request.scope,
      lookup,
      word,
      activeText.language,
    );
    if (result.linkError) {
      if (!lookupIsCurrent(request)) return;
      setLookupLoading(false);
      setLookup(result);
      return;
    }
    await settleLookup(request, {
      language: activeText.language,
      surface,
      sentence,
      result,
    });
  }

  async function handleRetry() {
    if (!lastClicked || !activeText || !currentPage) return;
    // Retry without a precise offset — reuse last sentence if any.
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const request = beginLookup(activeText.id);
    const result = await runLookup(
      request.scope,
      lastClicked,
      activeText.language,
      { bypassSession: true },
    );
    await settleLookup(request, {
      language: activeText.language,
      surface: lastClicked,
      sentence: lastSentence,
      result,
    });
  }

  async function handleTryAlternative(word: string) {
    if (!activeText) return;
    const trimmed = word.trim();
    if (!trimmed) return;
    setShowWordSearch(false);
    setLastClicked(trimmed);
    setTryAlternativeSeed(trimmed);
    setLookupLoading(true);
    const request = beginLookup(activeText.id);
    const result = await runLookup(request.scope, trimmed, activeText.language, {
      bypassSession: true,
    });
    await settleLookup(request, {
      language: activeText.language,
      surface: trimmed,
      sentence: lastSentence,
      result,
    });
  }

  /** Lookup typed from the header search form (not tied to a clicked word). */
  async function handleWordSearch(word: string) {
    if (!activeText) return;
    const trimmed = word.trim();
    if (!trimmed) return;
    setShowWordSearch(false);
    setLastClicked(trimmed);
    setLastSentence("");
    setTryAlternativeSeed(trimmed);
    setLookupLoading(true);
    const request = beginLookup(activeText.id);
    const result = await runLookup(request.scope, trimmed, activeText.language, {
      bypassSession: true,
    });
    await settleLookup(request, {
      language: activeText.language,
      surface: trimmed,
      sentence: "",
      result,
    });
  }

  async function handleSelectHistory(row: LookupRow) {
    if (!activeText) return;
    setShowWordSearch(false);
    setLastClicked(row.surface);
    setLastSentence(row.sentence);
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const request = beginLookup(activeText.id);
    if (row.status === "not_found") {
      const result = await runLookup(request.scope, row.surface, row.language, {
        bypassSession: true,
      });
      if (!lookupIsCurrent(request)) return;
      if (result.status === "found" && scopeWritable(request.scope)) {
        const promoted = await promoteNotFoundLookup(request.scope.db, row.id, {
          lemma: result.lemma,
          chain: result.opened.map((entry) => entry.word),
        });
        if (promoted && result.lemma) {
          const context = await addContextIfNew(request.scope.db, {
            language: row.language,
            lemma: result.lemma,
            sentence: row.sentence,
          });
          if (!context.ok && lookupIsCurrent(request)) {
            setStorageNote(context.error.message);
          }
        }
        const historyRows = await listLookupsForLanguage(
          request.scope.db,
          activeText.language,
        );
        if (lookupIsCurrent(request)) setHistory(historyRows);
        if (promoted && request.scope.userId && syncAcceptsNewWork()) {
          void performSync(true);
        }
      }
      if (!lookupIsCurrent(request)) return;
      const contexts =
        result.lemma && result.status === "found"
          ? (
              await listContextsForLemma(
                request.scope.db,
                row.language,
                result.lemma,
              )
            ).map((context) => context.sentence)
          : [];
      setLookup({ ...result, contexts });
      setLookupLoading(false);
      return;
    }
    const result = await reopenHistoryLookup(request.scope, row, {
      bypassSession: true,
    });
    if (!lookupIsCurrent(request)) return;
    setLookup(result);
    setLookupLoading(false);
  }

  async function handleDeleteHistory(row: LookupRow) {
    const scope = captureScope();
    try {
      await deleteLookup(scope.db, row.id);
      await releaseParkedNote(scope.db);
      if (
        scope.userId &&
        getActiveUserId() === scope.userId &&
        syncAcceptsNewWork()
      ) {
        void performSync(true);
      }
    } catch {
      // Still drop from UI if the row is already gone.
    }
    setHistory((current) => current.filter((item) => item.id !== row.id));
  }

  function backToHistory() {
    if (lookup) setStashedLookup(lookup);
    setLookup(null);
    setTryAlternativeSeed(null);
    setShowWordSearch(false);
  }

  function backToPrevious() {
    if (!stashedLookup) return;
    setLookup(stashedLookup);
    setStashedLookup(null);
  }

  function clearLookup() {
    setLookup(null);
  }

  function onTextMissing() {
    setHistory([]);
    setLookup(null);
  }

  function clearTryAlternativeSeed() {
    setTryAlternativeSeed(null);
  }

  useEffect(() => {
    if (!activeText) return;
    let cancelled = false;
    const db = captureScope().db;
    const userId = getActiveUserId();
    async function loadHistory() {
      try {
        const rows = await listLookupsForLanguage(db, activeText!.language);
        if (!cancelled && getActiveUserId() === userId) setHistory(rows);
      } catch {
        if (!cancelled && getActiveUserId() === userId) setHistory([]);
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
    // Reload when the open text or the visible lookup changes. The row object
    // identity is not part of that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeText?.id, activeText?.language, lookup]);

  if (!activeText && history.length > 0) {
    setHistory([]);
  }

  return {
    lookup,
    stashedLookup,
    lookupLoading,
    lastClicked,
    tryAlternativeSeed,
    history,
    handleWordClick,
    handleOpenLemma,
    handleRetry,
    handleTryAlternative,
    handleWordSearch,
    handleSelectHistory,
    handleDeleteHistory,
    backToHistory,
    backToPrevious: stashedLookup ? backToPrevious : null,
    clearLookup,
    onTextMissing,
    onHistory: setHistory,
    clearTryAlternativeSeed,
  };
}

export type LookupModel = ReturnType<typeof useLookup>;
