"use client";

import { announceLibraryChange } from "@/lib/db/tabSignal";
import { newestHistoryMatches } from "@/lib/lookup/historyPage";
import { reopenHistoryLookup } from "@/lib/lookup/reopenHistory";
import {
  openLemmaLink,
  runLookup,
  type LookupResult,
} from "@/lib/lookup/runLookup";
import { requestPersistentStorage } from "@/lib/storagePersist";
import type { LibraryStore } from "@/lib/store/LibraryStore";
import type { LookupItem, LookupPage, TextItem } from "@/lib/store/types";
import { contextSentenceForOffset } from "@/lib/text/contextSentence";
import type { Page } from "@/lib/text/paginate";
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
  store: LibraryStore;
  textId: string;
  requestId: number;
};

type UseLookupOptions = {
  store: LibraryStore;
  storeRef: RefObject<LibraryStore>;
  activeText: TextItem | null;
  activeId: string | null;
  activeIdRef: RefObject<string | null>;
  currentPage: Page | null;
  setStorageNote: (message: string | null) => void;
  setDefsOpen: Dispatch<SetStateAction<boolean>>;
  setShowWordSearch: Dispatch<SetStateAction<boolean>>;
};

export function useLookup({
  store,
  storeRef,
  activeText,
  activeId,
  activeIdRef,
  currentPage,
  setStorageNote,
  setDefsOpen,
  setShowWordSearch,
}: UseLookupOptions) {
  const lookupRequestRef = useRef(0);
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  /** Kept while the history list is open so ← Previous can restore it. */
  const [stashedLookup, setStashedLookup] = useState<LookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  /** Set while a definition link is opening, so the wait names that word. */
  const [loadingLemma, setLoadingLemma] = useState<string | null>(null);

  function startLookup(lemma: string | null = null) {
    setLoadingLemma(lemma);
    setLookupLoading(true);
  }

  function stopLookup() {
    setLoadingLemma(null);
    setLookupLoading(false);
  }
  const [lastClicked, setLastClicked] = useState<string | null>(null);
  const [lastSentence, setLastSentence] = useState("");
  const [tryAlternativeSeed, setTryAlternativeSeed] = useState<string | null>(
    null,
  );
  const [history, setHistory] = useState<LookupItem[]>([]);
  const [historyNext, setHistoryNext] = useState<LookupPage["next"]>(null);
  const [historyEpoch, setHistoryEpoch] = useState(0);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const historyEpochRef = useRef(0);
  const historyRowsRef = useRef<LookupItem[]>([]);
  const historyNextRef = useRef<LookupPage["next"]>(null);
  const historyLoadingRef = useRef(false);
  const historyLanguageRef = useRef<string | null>(activeText?.language ?? null);
  // Per language. A delete bumps that language so a page fetched earlier
  // cannot paint the row again after the list has dropped it.
  const historyGenerationRef = useRef(new Map<string, number>());
  const pendingHistoryDeletesRef = useRef(new Set<string>());
  const historyDeleteAttemptRef = useRef(new Map<string, number>());
  const lookupRef = useRef(lookup);
  const [seenActiveId, setSeenActiveId] = useState(activeId);
  if (activeId !== seenActiveId) {
    setSeenActiveId(activeId);
    // Cleared before paint. The request id moves in the layout effect below:
    // react-hooks/refs rejects writing the ref during this render.
    stopLookup();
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

  useLayoutEffect(() => {
    lookupRef.current = lookup;
  }, [lookup]);

  useLayoutEffect(() => {
    historyRowsRef.current = history;
    historyNextRef.current = historyNext;
  }, [history, historyNext]);

  useLayoutEffect(() => {
    historyLanguageRef.current = activeText?.language ?? null;
  }, [activeText?.language]);

  function historyGeneration(language: string): number {
    return historyGenerationRef.current.get(language) ?? 0;
  }

  function withoutPendingHistoryDeletes(lookups: LookupItem[]): LookupItem[] {
    const pending = pendingHistoryDeletesRef.current;
    if (pending.size === 0) return lookups;
    return lookups.filter((item) => !pending.has(item.id));
  }

  function replaceHistory(page: LookupPage) {
    historyEpochRef.current += 1;
    historyLoadingRef.current = false;
    setHistoryEpoch(historyEpochRef.current);
    setHistory(withoutPendingHistoryDeletes(page.lookups));
    setHistoryNext(page.next);
    setHistoryLoadingMore(false);
  }

  function reloadOpenContexts() {
    const lemma = lookupRef.current?.lemma;
    const language = activeText?.language;
    if (!lemma || !language) return;
    const targetStore = storeRef.current;
    void targetStore.listContexts(language, lemma).then((res) => {
      if (!res.ok || storeRef.current !== targetStore) return;
      setLookup((current) =>
        current && current.lemma === lemma
          ? { ...current, contexts: res.value }
          : current,
      );
    });
  }

  function onHistory(page: LookupPage) {
    replaceHistory(page);
    reloadOpenContexts();
  }

  /** Focus refresh. An unchanged newest page keeps the scroll position and older pages. */
  function onFocusHistory(page: LookupPage) {
    const visible = {
      lookups: withoutPendingHistoryDeletes(page.lookups),
      next: page.next,
    };
    if (!newestHistoryMatches(historyRowsRef.current, visible)) {
      replaceHistory(visible);
    }
    reloadOpenContexts();
  }

  function beginLookup(textId: string): LookupRequest {
    lookupRequestRef.current += 1;
    return {
      store: storeRef.current,
      textId,
      requestId: lookupRequestRef.current,
    };
  }

  function lookupIsCurrent(request: LookupRequest): boolean {
    return (
      lookupRequestRef.current === request.requestId &&
      activeIdRef.current === request.textId &&
      storeRef.current === request.store
    );
  }

  async function recordLookup(
    targetStore: LibraryStore,
    input: {
      language: string;
      surface: string;
      sentence: string;
      lemma: string | null;
      status: "found";
      chain?: string[];
    },
  ): Promise<string[]> {
    try {
      const saved = await targetStore.recordLookup(input);
      if (storeRef.current !== targetStore) return [];
      if (!saved.ok) {
        setStorageNote(saved.error.message);
        return [];
      }
      if (saved.value.contextError) {
        setStorageNote(saved.value.contextError);
      }
      setHistory((current) => {
        const without = current.filter(
          (item) => item.id !== saved.value.lookup.id,
        );
        return [saved.value.lookup, ...without];
      });
      announceLibraryChange(targetStore.userId);
      if (targetStore.kind === "guest") {
        await requestPersistentStorage();
      }
      return saved.value.contexts;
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
    if (input.result.status !== "found") {
      if (!lookupIsCurrent(request)) return;
      stopLookup();
      setLookup(
        input.displaySurface
          ? { ...input.result, surface: input.displaySurface }
          : input.result,
      );
      return;
    }

    let contexts: string[] = [];
    if (storeRef.current === request.store) {
      contexts = await recordLookup(request.store, {
        language: input.language,
        surface: input.surface,
        sentence: input.sentence,
        lemma: input.result.lemma,
        status: "found",
        chain: input.result.opened.map((entry) => entry.word),
      });
    }
    if (!lookupIsCurrent(request)) return;
    stopLookup();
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
    startLookup();
    const request = beginLookup(activeText.id);
    const result = await runLookup(word, activeText.language);
    await settleLookup(request, {
      language: activeText.language,
      surface: word,
      sentence,
      result,
    });
  }

  async function handleOpenLemma(word: string) {
    if (!activeText || !lookup) return;
    startLookup(word);
    const request = beginLookup(activeText.id);
    const surface = lookup.surface;
    const sentence = lastSentence;
    const result = await openLemmaLink(lookup, word, activeText.language);
    if (result.linkError) {
      if (!lookupIsCurrent(request)) return;
      stopLookup();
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
    setTryAlternativeSeed(null);
    startLookup();
    const request = beginLookup(activeText.id);
    const result = await runLookup(lastClicked, activeText.language, {
      bypassSession: true,
    });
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
    startLookup();
    const request = beginLookup(activeText.id);
    const result = await runLookup(trimmed, activeText.language, {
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
    startLookup();
    const request = beginLookup(activeText.id);
    const result = await runLookup(trimmed, activeText.language, {
      bypassSession: true,
    });
    await settleLookup(request, {
      language: activeText.language,
      surface: trimmed,
      sentence: "",
      result,
    });
  }

  async function handleSelectHistory(row: LookupItem) {
    if (!activeText) return;
    setShowWordSearch(false);
    setLastClicked(row.surface);
    setLastSentence(row.sentence);
    setTryAlternativeSeed(null);
    startLookup();
    const request = beginLookup(activeText.id);

    if (row.status === "not_found") {
      const result = await runLookup(row.surface, row.language, {
        bypassSession: true,
      });
      if (!lookupIsCurrent(request)) return;
      let contexts: string[] = [];
      if (result.status === "found" && storeRef.current === request.store) {
        const promoted = await request.store.promoteLookup(row.id, {
          lemma: result.lemma,
          chain: result.opened.map((entry) => entry.word),
        });
        if (!lookupIsCurrent(request)) return;
        if (!promoted.ok) {
          setStorageNote(promoted.error.message);
        } else {
          if (promoted.value.contextError) {
            setStorageNote(promoted.value.contextError);
          }
          contexts = promoted.value.contexts;
          setHistory((current) =>
            current.map((item) =>
              item.id === promoted.value.lookup.id
                ? promoted.value.lookup
                : item,
            ),
          );
          announceLibraryChange(request.store.userId);
        }
      }
      setLookup({ ...result, contexts });
      stopLookup();
      return;
    }

    const result = await reopenHistoryLookup(request.store, row, {
      bypassSession: true,
    });
    if (!lookupIsCurrent(request)) return;
    setLookup(result);
    stopLookup();
  }

  function restoreHistoryRow(row: LookupItem) {
    setHistory((current) => {
      if (current.some((item) => item.id === row.id)) return current;
      return [...current, row].sort((a, b) => {
        if (a.looked_up_at !== b.looked_up_at) return b.looked_up_at - a.looked_up_at;
        if (a.id === b.id) return 0;
        return a.id < b.id ? 1 : -1;
      });
    });
  }

  async function handleDeleteHistory(row: LookupItem) {
    const targetStore = storeRef.current;
    const attempt = (historyDeleteAttemptRef.current.get(row.id) ?? 0) + 1;
    historyDeleteAttemptRef.current.set(row.id, attempt);
    pendingHistoryDeletesRef.current.add(row.id);
    historyGenerationRef.current.set(
      row.language,
      historyGeneration(row.language) + 1,
    );
    // Drop the row before deleteLookup returns. A slow account write used to
    // leave it in the list until a later reload.
    setHistory((current) => current.filter((item) => item.id !== row.id));

    function attemptIsCurrent(): boolean {
      return (
        historyDeleteAttemptRef.current.get(row.id) === attempt &&
        storeRef.current === targetStore
      );
    }

    try {
      const res = await targetStore.deleteLookup(row.id);
      if (!attemptIsCurrent()) return;
      historyDeleteAttemptRef.current.delete(row.id);
      pendingHistoryDeletesRef.current.delete(row.id);
      if (!res.ok) {
        restoreHistoryRow(row);
        setStorageNote(res.error.message);
        return;
      }
      historyGenerationRef.current.set(
        row.language,
        historyGeneration(row.language) + 1,
      );
      announceLibraryChange(targetStore.userId);
    } catch {
      if (!attemptIsCurrent()) return;
      historyDeleteAttemptRef.current.delete(row.id);
      pendingHistoryDeletesRef.current.delete(row.id);
      restoreHistoryRow(row);
      setStorageNote("Could not remove that history item.");
    }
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
    replaceHistory({ lookups: [], next: null });
    setLookup(null);
  }

  async function loadMoreHistory() {
    const cursor = historyNextRef.current;
    const language = historyLanguageRef.current;
    if (!cursor || !language || historyLoadingRef.current) return;
    const epoch = historyEpochRef.current;
    const generation = historyGeneration(language);
    const targetStore = storeRef.current;
    historyLoadingRef.current = true;
    setHistoryLoadingMore(true);
    try {
      const res = await targetStore.listLookups(language, cursor);
      if (
        historyEpochRef.current !== epoch ||
        historyGeneration(language) !== generation ||
        storeRef.current !== targetStore ||
        historyLanguageRef.current !== language
      ) {
        return;
      }
      if (!res.ok) {
        setStorageNote(res.error.message);
        return;
      }
      setHistory((current) => {
        const seen = new Set(current.map((item) => item.id));
        const extra = withoutPendingHistoryDeletes(res.value.lookups).filter(
          (item) => !seen.has(item.id),
        );
        return extra.length > 0 ? [...current, ...extra] : current;
      });
      setHistoryNext(res.value.next);
    } catch {
      if (
        historyEpochRef.current === epoch &&
        storeRef.current === targetStore
      ) {
        setStorageNote("Could not load more history.");
      }
    } finally {
      if (historyEpochRef.current === epoch) {
        historyLoadingRef.current = false;
        setHistoryLoadingMore(false);
      }
    }
  }

  function clearTryAlternativeSeed() {
    setTryAlternativeSeed(null);
  }

  useEffect(() => {
    pendingHistoryDeletesRef.current.clear();
    historyDeleteAttemptRef.current.clear();
    historyGenerationRef.current.clear();
  }, [store]);

  useEffect(() => {
    if (!activeText) return;
    let cancelled = false;
    const targetStore = store;
    const language = activeText.language;

    async function loadHistory() {
      const epoch = historyEpochRef.current + 1;
      historyEpochRef.current = epoch;
      historyLoadingRef.current = false;
      const generation = historyGeneration(language);
      try {
        const res = await targetStore.listLookups(language);
        if (
          cancelled ||
          epoch !== historyEpochRef.current ||
          historyGeneration(language) !== generation ||
          storeRef.current !== targetStore
        ) {
          return;
        }
        if (res.ok) {
          historyLoadingRef.current = false;
          setHistoryEpoch(epoch);
          setHistory(withoutPendingHistoryDeletes(res.value.lookups));
          setHistoryNext(res.value.next);
          setHistoryLoadingMore(false);
        } else {
          historyLoadingRef.current = false;
          setHistoryEpoch(epoch);
          setHistory([]);
          setHistoryNext(null);
          setHistoryLoadingMore(false);
        }
      } catch {
        if (
          !cancelled &&
          epoch === historyEpochRef.current &&
          storeRef.current === targetStore
        ) {
          historyLoadingRef.current = false;
          setHistoryEpoch(epoch);
          setHistory([]);
          setHistoryNext(null);
          setHistoryLoadingMore(false);
        }
      }
    }

    void loadHistory();
    return () => {
      cancelled = true;
    };
    // Reload when the store, open text, or its language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, activeText?.id, activeText?.language]);

  if (!activeText && (history.length > 0 || historyNext)) {
    setHistory([]);
    setHistoryNext(null);
  }

  return {
    lookup,
    stashedLookup,
    lookupLoading,
    loadingLemma,
    lastClicked,
    tryAlternativeSeed,
    history,
    historyHasMore: historyNext !== null,
    historyLoadingMore,
    historyScrollKey: historyEpoch,
    loadMoreHistory,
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
    onHistory,
    onFocusHistory,
    historyGeneration,
    clearTryAlternativeSeed,
  };
}

export type LookupModel = ReturnType<typeof useLookup>;
