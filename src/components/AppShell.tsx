"use client";

import {
  AuthControls,
  type AuthControlsHandle,
} from "@/components/AuthControls";
import { BrandMark } from "@/components/BrandMark";
import {
  DefinitionAttribution,
  DefinitionPanel,
} from "@/components/DefinitionPanel";
import { LanguageList } from "@/components/LanguageList";
import { ReaderPage } from "@/components/ReaderPage";
import { ConfirmDialog, LoginSyncDialog } from "@/components/SyncDialogs";
import { deleteUser, signOut, useSession } from "@/lib/auth-client";
import {
  MAX_TEXT_CHARS,
  MAX_TITLE_CHARS,
  SYNC_FETCH_TIMEOUT_MS,
  WIKTAPI_RATE_PER_MINUTE,
} from "@/lib/config";
import { clearActiveDatabase, clearGuestDatabase } from "@/lib/db/clearAll";
import { addContextIfNew, listContextsForLemma } from "@/lib/db/contexts";
import { clearSyncErrors, hasParkedRows, hasUnsyncedRows } from "@/lib/db/unsynced";
import {
  exportGuestData,
  importGuestData,
  writeImportTombstones,
} from "@/lib/db/exportImport";
import {
  addLookup,
  deleteLookup,
  listLookupsForLanguage,
  promoteNotFoundLookup,
} from "@/lib/db/lookups";
import {
  countGuestData,
  guestHasData,
  mergeGuestIntoActiveDb,
  type GuestDataCounts,
} from "@/lib/db/mergeGuest";
import { getActiveUserId, getDb, setDbUser } from "@/lib/db/schema";
import {
  LIBRARY_CHANNEL,
  acceptsLibrarySignal,
  announceLibraryChange,
  libraryTabId,
  type LibrarySignal,
} from "@/lib/db/tabSignal";
import { captureScope, scopeWritable, type DbScope } from "@/lib/db/scope";
import { deleteText, listTexts, saveText, truncateTitle } from "@/lib/db/texts";
import type { LookupRow, TextRow } from "@/lib/db/types";
import { charLength } from "@/lib/charLength";
import { fetchWithDeadline } from "@/lib/net/fetchWithDeadline";
import { textLimitLabel } from "@/lib/formatSyncLimit";
import { textTooLongMessage } from "@/lib/limitMessages";
import { findExactCodeMatch, findExactLabelMatch } from "@/lib/languages/match";
import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
  type LanguageOption,
} from "@/lib/languages/types";
import { useLanguages } from "@/lib/languages/useLanguages";
import { clearDefineCache } from "@/lib/lookup/fetchDefine";
import { reopenHistoryLookup } from "@/lib/lookup/reopenHistory";
import {
  openLemmaLink,
  runLookup,
  type LookupResult,
} from "@/lib/lookup/runLookup";
import {
  editPreferences,
  readPreferences,
  resetPreferences,
  writePreferenceRecord,
  type LocalPreferences,
} from "@/lib/preferences";
import { requestPersistentStorage } from "@/lib/storagePersist";
import {
  currentEpoch,
  currentSyncHold,
  holdSync,
  releaseSyncHold,
  syncAcceptsNewWork,
} from "@/lib/sync/epoch";
import { enqueueAccountWork } from "@/lib/sync/queue";
import { fetchAccountSnapshot, runAccountSync } from "@/lib/sync/runSync";
import { contextSentenceForOffset } from "@/lib/text/contextSentence";
import { paginateText } from "@/lib/text/paginate";
import {
  FormEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ToggleEvent,
} from "react";
import { createPortal } from "react-dom";

type AppShellProps = {
  oauth: { github: boolean; google: boolean };
};

export function AppShell({ oauth }: AppShellProps) {
  const { data: session, isPending: sessionPending } = useSession();
  const formTitleId = useId();
  const languageFieldId = useId();
  const languageListId = useId();
  const textSwitcherId = useId();
  const textSwitcherMenuId = useId();
  const importInputId = useId();
  const menuId = useId();
  const importInputRef = useRef<HTMLInputElement>(null);
  const authControlsRef = useRef<AuthControlsHandle>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const textSwitcherRef = useRef<HTMLDivElement>(null);
  const textSwitcherTriggerRef = useRef<HTMLButtonElement>(null);
  const textSwitcherMenuRef = useRef<HTMLDivElement>(null);
  const [textSwitcherOpen, setTextSwitcherOpen] = useState(false);
  const [textSwitcherMenuPos, setTextSwitcherMenuPos] = useState({
    top: 0,
    left: 0,
    width: 0,
  });
  const previousUserIdRef = useRef<string | null | undefined>(undefined);
  const activeIdRef = useRef<string | null>(null);
  const lookupRequestRef = useRef(0);
  const showFormRef = useRef(true);
  const loginPrefSnapshotRef = useRef<LocalPreferences | null>(null);

  const initialPrefs = useMemo(() => readPreferences(), []);

  const [ready, setReady] = useState(false);
  const [texts, setTexts] = useState<TextRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftLanguage, setDraftLanguage] = useState(initialPrefs.language);
  const [draftLanguageLabel, setDraftLanguageLabel] = useState(
    initialPrefs.languageLabel ||
      (initialPrefs.language === ANY_LANGUAGE_CODE
        ? ANY_LANGUAGE_LABEL
        : initialPrefs.language),
  );
  const [draftContent, setDraftContent] = useState("");
  const [languageQuery, setLanguageQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);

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
  const [highlighting, setHighlighting] = useState(initialPrefs.highlighting);
  const [showLoginSyncPrompt, setShowLoginSyncPrompt] = useState(false);
  const [showImportPrompt, setShowImportPrompt] = useState(false);
  const importPendingRef = useRef<unknown>(null);
  const [showClearBrowserPrompt, setShowClearBrowserPrompt] = useState(false);
  const [showClearAccountPrompt, setShowClearAccountPrompt] = useState(false);
  const [showCloseAccountPrompt, setShowCloseAccountPrompt] = useState(false);
  const [showRemoveTextPrompt, setShowRemoveTextPrompt] = useState(false);
  const [loginGuestCounts, setLoginGuestCounts] =
    useState<GuestDataCounts | null>(null);
  const limitLabel = useMemo(() => textLimitLabel(), []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showLegal, setShowLegal] = useState(false);
  /** Compact layout only: definitions drawer open. Wide landscape always shows both panels. */
  const [defsOpen, setDefsOpen] = useState(false);
  /** Header search: show the word lookup form in the definitions panel. */
  const [showWordSearch, setShowWordSearch] = useState(false);
  const [storageNote, setStorageNoteState] = useState<string | null>(null);
  const [noteRetry, setNoteRetry] = useState(false);
  const noteRetryRef = useRef(false);
  function setStorageNote(message: string | null) {
    setStorageNoteState(message);
    noteRetryRef.current = false;
    setNoteRetry(false);
  }
  function showParkedNote(message: string) {
    setStorageNoteState(message);
    noteRetryRef.current = true;
    setNoteRetry(true);
  }

  const choosingLanguage = showForm;
  // Keep the language list reachable while pasting a text on portrait.
  const defsVisible = defsOpen || choosingLanguage;
  const { languages, matches, loadError, findByCode } =
    useLanguages(languageQuery);

  const activeText = texts.find((text) => text.id === activeId) ?? null;

  const pages = useMemo(() => {
    if (!activeText) return [];
    return paginateText(activeText.content, activeText.language);
  }, [activeText]);

  const currentPage = pages[pageIndex] ?? null;

  async function reloadTextsFromDb(db: DbScope["db"], userId: string | null) {
    const rows = await listTexts(db);
    if (getActiveUserId() !== userId) return;
    setTexts(rows);
    setActiveId((current) => {
      if (current && rows.some((row) => row.id === current)) return current;
      if (rows.length > 0) return rows[rows.length - 1]!.id;
      return null;
    });
    if (rows.length === 0) setShowForm(true);
  }

  /** Apply one sync. Caller must already be on the account queue, or be the queue. */
  async function syncNow(quiet: boolean, scope: DbScope): Promise<void> {
    if (!scope.userId || getActiveUserId() !== scope.userId) return;
    const result = await runAccountSync(scope.db, scope.epoch);
    if (result.aborted || getActiveUserId() !== scope.userId) return;
    announceLibraryChange(scope.userId);
    applyPreferencesToUi(readPreferences());
    await reloadTextsFromDb(scope.db, scope.userId);
    if (result.limitError && result.error) {
      showParkedNote(result.error);
      return;
    }
    if (result.parkedNote) {
      showParkedNote(result.parkedNote);
      return;
    }
    if (result.ok && result.pullFailed) {
      setStorageNote(
        "Could not download account data. Local changes were still uploaded.",
      );
      return;
    }
    if (!result.ok) {
      if (!quiet) setStorageNote(result.error ?? "Sync failed.");
      return;
    }
    if (
      !quiet &&
      (result.pulled.texts > 0 ||
        result.pulled.lookups > 0 ||
        result.pulled.contexts > 0)
    ) {
      setStorageNote(
        `Synced from account: ${result.pulled.texts} texts, ${result.pulled.lookups} lookups, ${result.pulled.contexts} contexts.`,
      );
    }
  }

  async function releaseParkedNote(db: DbScope["db"]) {
    if (!noteRetryRef.current) return;
    if (await hasParkedRows(db)) return;
    setStorageNote(null);
  }

  async function retryParked() {
    const scope = captureScope();
    setStorageNote(null);
    await enqueueAccountWork(async () => {
      if (!scopeWritable(scope)) return;
      await clearSyncErrors(scope.db);
      if (scope.userId) await syncNow(false, scope);
    });
  }

  function performSync(quiet = false): Promise<void> {
    if (!syncAcceptsNewWork()) return Promise.resolve();
    const scope = captureScope();
    if (!scope.userId) return Promise.resolve();
    return enqueueAccountWork(() => syncNow(quiet, scope));
  }

  useEffect(() => {
    if (sessionPending) return;

    let cancelled = false;
    const userId = session?.user?.id ?? null;
    const previousUserId = previousUserIdRef.current;
    const justLoggedIn = Boolean(userId && userId !== previousUserId);

    const userChanged = userId !== previousUserId;
    if (userChanged) clearDefineCache();

    async function load() {
      try {
        // Hold before the first await so "online" cannot sync before the choice.
        if (justLoggedIn && userId) holdSync("login-choice");
        setDbUser(userId);
        const db = captureScope().db;

        const rows = await listTexts(db);
        if (cancelled || getActiveUserId() !== userId) return;
        previousUserIdRef.current = userId;
        setTexts(rows);
        if (userChanged) {
          if (rows.length > 0) {
            setActiveId(rows[rows.length - 1]!.id);
            setShowForm(false);
          } else {
            setActiveId(null);
            setShowForm(true);
          }
        } else {
          setActiveId((current) => {
            if (current && rows.some((row) => row.id === current)) return current;
            if (rows.length > 0) return rows[rows.length - 1]!.id;
            return null;
          });
          if (rows.length === 0) setShowForm(true);
        }

        const prefs = readPreferences();
        setHighlighting(prefs.highlighting);

        if (justLoggedIn && userId) {
          const guestData = await guestHasData();
          if (cancelled || getActiveUserId() !== userId) return;
          if (guestData) {
            // One-time choice: bring guest rows into the account, or discard.
            loginPrefSnapshotRef.current = readPreferences();
            setLoginGuestCounts(await countGuestData());
            setShowLoginSyncPrompt(true);
          } else {
            if (currentSyncHold() === "login-choice") releaseSyncHold();
            await performSync(true);
          }
        } else if (userId) {
          void performSync(true);
        }
      } catch {
        if (!cancelled) {
          setStorageNote(
            "Browser storage is unavailable — texts won’t persist across reloads.",
          );
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
    // performSync is stable enough via refs; re-run on auth identity only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionPending, session?.user?.id]);

  useEffect(() => {
    function onOnline() {
      if (session?.user && syncAcceptsNewWork()) void performSync(true);
    }
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  useEffect(() => {
    showFormRef.current = showForm;
  }, [showForm]);

  function applyPreferencesToUi(
    prefs: LocalPreferences,
    forceDraft = false,
  ) {
    setHighlighting(prefs.highlighting);
    if (forceDraft || !showFormRef.current) {
      setDraftLanguage(prefs.language);
      setDraftLanguageLabel(prefs.languageLabel || prefs.language);
    }
  }

  useEffect(() => {
    setActiveIndex(0);
  }, [languageQuery]);

  useEffect(() => {
    const selected = findByCode(draftLanguage);
    if (selected) setDraftLanguageLabel(selected.label);
  }, [draftLanguage, languages]);

  useEffect(() => {
    activeIdRef.current = activeId;
    lookupRequestRef.current += 1;
    setLookupLoading(false);
    setPageIndex(0);
    setLookup(null);
    setStashedLookup(null);
    setLastClicked(null);
    setLastSentence("");
    setTryAlternativeSeed(null);
    setShowWordSearch(false);
  }, [activeId]);

  useEffect(() => {
    if (pageIndex >= pages.length && pages.length > 0) {
      setPageIndex(pages.length - 1);
    }
  }, [pageIndex, pages.length]);

  useEffect(() => {
    if (!activeText) {
      setHistory([]);
      return;
    }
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
  }, [activeText?.id, activeText?.language, lookup]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(LIBRARY_CHANNEL);
    channel.onmessage = (event: MessageEvent<LibrarySignal>) => {
      if (!acceptsLibrarySignal(getActiveUserId(), libraryTabId(), event.data)) {
        return;
      }
      const userId = getActiveUserId();
      const db = getDb();
      void (async () => {
        await reloadTextsFromDb(db, userId);
        if (getActiveUserId() !== userId) return;
        const rows = await listTexts(db);
        const open = rows.find((row) => row.id === activeIdRef.current);
        if (!open) {
          setHistory([]);
          setLookup(null);
          return;
        }
        const historyRows = await listLookupsForLanguage(db, open.language);
        if (getActiveUserId() !== userId) return;
        setHistory(historyRows);
      })();
    };
    return () => channel.close();
  }, []);

  function chooseLanguage(language: LanguageOption) {
    setDraftLanguage(language.code);
    setDraftLanguageLabel(language.label);
    setLanguageQuery(language.label);
    editPreferences({
      language: language.code,
      languageLabel: language.label,
    });
    if (session?.user && syncAcceptsNewWork()) void performSync(true);
  }

  function languageFromEnter(): LanguageOption | null {
    if (languages) {
      const byLabel = findExactLabelMatch(languages, languageQuery);
      if (byLabel) return byLabel;
    }

    const highlighted = matches[activeIndex] ?? null;
    if (highlighted) return highlighted;

    if (matches.length === 1) return matches[0];

    if (languages) {
      return findExactCodeMatch(languages, languageQuery);
    }

    return null;
  }

  function handleLanguageKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setLanguageQuery("");
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const language = languageFromEnter();
      if (language) chooseLanguage(language);
      return;
    }

    if (matches.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % matches.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + matches.length) % matches.length);
    }
  }

  function resetDraft() {
    setDraftTitle("");
    setDraftContent("");
    setLanguageQuery("");
    setFormError(null);
  }

  function startNewText() {
    resetDraft();
    setShowInfo(false);
    setShowLegal(false);
    setShowWordSearch(false);
    setShowForm(true);
  }

  function openInfo() {
    setShowLegal(false);
    setShowInfo(true);
  }

  function closeInfo() {
    setShowInfo(false);
  }

  function openLegal() {
    setShowInfo(false);
    setShowLegal(true);
  }

  function closeLegal() {
    setShowLegal(false);
  }

  const showOverlay = showInfo || showLegal;

  function beginLookup(textId: string): {
    scope: DbScope;
    textId: string;
    requestId: number;
  } {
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
    request: { scope: DbScope; textId: string; requestId: number },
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draftContent.trim();
    if (!content || !draftLanguage) return;

    const contentChars = charLength(content);
    if (contentChars > MAX_TEXT_CHARS) {
      setFormError(textTooLongMessage(contentChars));
      return;
    }

    const saved: TextRow = {
      id: crypto.randomUUID(),
      title: truncateTitle(draftTitle.trim()),
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
      content,
      created_at: Date.now(),
      synced_at: "",
    };

    const scope = captureScope();
    let stored = saved;
    try {
      const result = await saveText(scope.db, saved);
      if (!result.ok) {
        setFormError(result.error.message);
        return;
      }
      stored = result.text;
      announceLibraryChange(scope.userId);
    } catch {
      setFormError("Could not save the text in this browser.");
      return;
    }

    editPreferences({
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
    });
    setTexts((current) => [...current, stored]);
    setActiveId(stored.id);
    setShowInfo(false);
    setShowLegal(false);
    setShowForm(false);
    resetDraft();

    if (
      scope.userId &&
      getActiveUserId() === scope.userId &&
      syncAcceptsNewWork()
    ) {
      await performSync(true);
    }
  }

  async function confirmRemoveActiveText() {
    setShowRemoveTextPrompt(false);
    if (!activeId) return;
    const id = activeId;
    const scope = captureScope();
    try {
      await deleteText(scope.db, id);
      announceLibraryChange(scope.userId);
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
    const remaining = texts.filter((text) => text.id !== id);
    setTexts(remaining);
    if (remaining.length === 0) {
      setActiveId(null);
      startNewText();
    } else {
      setActiveId(remaining[remaining.length - 1]!.id);
      setShowForm(false);
    }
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
        const history = await listLookupsForLanguage(
          request.scope.db,
          activeText.language,
        );
        if (lookupIsCurrent(request)) setHistory(history);
        if (
          promoted &&
          request.scope.userId &&
          syncAcceptsNewWork()
        ) {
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

  function closeMenu() {
    menuRef.current?.hidePopover();
  }

  useEffect(() => {
    if (!textSwitcherOpen) return;

    function placeMenu() {
      const trigger = textSwitcherTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const margin = 8;
      const width = Math.min(
        Math.max(rect.width, 16 * 16),
        window.innerWidth - margin * 2,
      );
      let left = rect.left;
      if (left + width > window.innerWidth - margin) {
        left = rect.right - width;
      }
      left = Math.max(margin, left);

      let top = rect.bottom + 6;
      const estimatedMaxHeight = Math.min(window.innerHeight * 0.5, 20 * 16);
      if (top + estimatedMaxHeight > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - 6 - estimatedMaxHeight);
      }

      setTextSwitcherMenuPos({ top, left, width });
    }

    placeMenu();

    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      const inTrigger = textSwitcherRef.current?.contains(target);
      const inMenu = textSwitcherMenuRef.current?.contains(target);
      if (!inTrigger && !inMenu) setTextSwitcherOpen(false);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setTextSwitcherOpen(false);
    }

    window.addEventListener("resize", placeMenu);
    window.addEventListener("scroll", placeMenu, true);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", placeMenu);
      window.removeEventListener("scroll", placeMenu, true);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [textSwitcherOpen]);

  useEffect(() => {
    setTextSwitcherOpen(false);
  }, [activeId, showForm]);

  function toggleHighlighting() {
    const next = !highlighting;
    setHighlighting(next);
    editPreferences({ highlighting: next });
    if (session?.user && syncAcceptsNewWork()) void performSync(true);
  }

  function reopenHoldIf(expected: "login-choice" | "flushing" | "teardown") {
    if (currentSyncHold() === expected) releaseSyncHold();
  }

  async function handleLoginBringGuest() {
    const scope = captureScope();
    setShowLoginSyncPrompt(false);
    setLoginGuestCounts(null);

    await enqueueAccountWork(async () => {
      if (await guestHasData()) {
        try {
          const merged = await mergeGuestIntoActiveDb(scope.db);
          if (!merged.ok) {
            setStorageNote(merged.error);
          } else {
            await reloadTextsFromDb(scope.db, scope.userId);
            const reassigned = merged.reassigned
              ? ` ${merged.reassigned} kept under a new id because that id was already in the account with different text.`
              : "";
            setStorageNote(
              `Moved ${merged.counts.texts} texts, ${merged.counts.lookups} lookups, and ${merged.counts.contexts} context sentences into this account.${reassigned}`,
            );
          }
        } catch {
          setStorageNote("Could not move data from before sign-in.");
        }
      }

      reopenHoldIf("login-choice");
      await syncNow(false, captureScope());
    });
  }

  async function handleLoginDiscardGuest() {
    setShowLoginSyncPrompt(false);
    setLoginGuestCounts(null);

    await enqueueAccountWork(async () => {
      try {
        await clearGuestDatabase();
        setStorageNote("Discarded browser data from before sign-in.");
      } catch {
        setStorageNote("Could not discard browser data.");
      }

      reopenHoldIf("login-choice");
      await syncNow(true, captureScope());
    });
  }

  async function handleLoginCancelGuest() {
    // Abort sign-in: leave guest data alone, do not sync, sign out.
    const scope = captureScope();
    setShowLoginSyncPrompt(false);
    setLoginGuestCounts(null);
    holdSync("teardown");
    const snapshot = loginPrefSnapshotRef.current;
    if (snapshot) {
      writePreferenceRecord(snapshot);
      applyPreferencesToUi(snapshot);
    }
    await enqueueAccountWork(async () => {
      if (scope.userId) {
        try {
          await clearActiveDatabase(scope.db);
          announceLibraryChange(scope.userId);
        } catch {
          // Still sign out.
        }
      }
      try {
        await signOut();
      } catch {
        reopenHoldIf("teardown");
        setStorageNote("Could not cancel sign-in.");
      }
    });
  }

  async function requestSignOut() {
    const scope = captureScope();
    if (!scope.userId) {
      try {
        await signOut();
      } catch {
        setStorageNote("Could not sign out.");
      }
      return;
    }

    holdSync("flushing");
    const epoch = currentEpoch();
    await enqueueAccountWork(async () => {
      const first = await runAccountSync(scope.db, epoch);
      const unsyncedAfter = first.ok
        ? await hasUnsyncedRows(scope.db)
        : true;
      const second =
        first.ok && unsyncedAfter
          ? await runAccountSync(scope.db, epoch)
          : first;
      const stillUnsynced =
        second.ok && unsyncedAfter ? await hasUnsyncedRows(scope.db) : unsyncedAfter;
      if (second.aborted || !second.ok || stillUnsynced) {
        if (!second.aborted) {
          setStorageNote(
            second.error ??
              "Could not sign out because local changes are still unsynced.",
          );
        }
        reopenHoldIf("flushing");
        return;
      }

      holdSync("teardown");
      try {
        await clearActiveDatabase(scope.db);
        announceLibraryChange(scope.userId);
      } catch {
        reopenHoldIf("teardown");
        setStorageNote("Could not sign out.");
        return;
      }
      try {
        await signOut();
      } catch {
        reopenHoldIf("teardown");
        setStorageNote("Could not sign out.");
      }
    });
  }

  async function confirmClearBrowser() {
    setShowClearBrowserPrompt(false);
    const scope = captureScope();
    try {
      await clearGuestDatabase();
      announceLibraryChange(null);
      applyPreferencesToUi(resetPreferences(), true);
      await reloadTextsFromDb(scope.db, scope.userId);
      setStorageNote("Cleared all data stored in this browser.");
    } catch {
      setStorageNote("Could not clear browser data.");
    }
  }

  async function confirmClearAccountData() {
    const scope = captureScope();
    setShowClearAccountPrompt(false);
    holdSync("teardown");
    await enqueueAccountWork(async () => {
      try {
        const response = await fetchWithDeadline(
          "/api/account/data",
          { method: "DELETE" },
          SYNC_FETCH_TIMEOUT_MS,
        );
        if (!response.ok) {
          reopenHoldIf("teardown");
          setStorageNote("Could not clear account data on the server.");
          return;
        }
        await clearActiveDatabase(scope.db);
        announceLibraryChange(scope.userId);
        applyPreferencesToUi(resetPreferences(), true);
        await reloadTextsFromDb(scope.db, scope.userId);
        reopenHoldIf("teardown");
        setStorageNote("Cleared account data from this browser and the server.");
      } catch {
        reopenHoldIf("teardown");
        setStorageNote("Could not clear account data.");
      }
    });
  }

  async function confirmCloseAccount() {
    const scope = captureScope();
    setShowCloseAccountPrompt(false);
    holdSync("teardown");
    await enqueueAccountWork(async () => {
      try {
        const result = await deleteUser();
        if (result.error) {
          reopenHoldIf("teardown");
          setStorageNote(
            result.error.message ||
              "Could not close the account. Try signing in again, then retry.",
          );
          return;
        }
        await clearActiveDatabase(scope.db);
        announceLibraryChange(scope.userId);
        applyPreferencesToUi(resetPreferences(), true);
        setStorageNote("Account closed and personal data removed.");
      } catch {
        reopenHoldIf("teardown");
        setStorageNote(
          "Could not close the account. Try signing in again, then retry.",
        );
      }
    });
  }

  async function handleExport() {
    closeMenu();
    const scope = captureScope();
    try {
      const data = await exportGuestData(scope.db);
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `glossamer-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStorageNote(null);
    } catch {
      setStorageNote("Could not export data from this browser.");
    }
  }

  function importNote(result: {
    texts: number;
    lookups: number;
    contexts: number;
    skipped: { kind: string; id: string; reason: string }[];
  }): string {
    let note = `Imported ${result.texts} texts, ${result.lookups} lookups, ${result.contexts} contexts.`;
    if (result.skipped.length > 0) {
      const sample = result.skipped
        .slice(0, 3)
        .map((row) => `${row.kind} ${row.id || "(no id)"} (${row.reason})`)
        .join("; ");
      note = `${note} Skipped ${result.skipped.length}: ${sample}.`;
    }
    return note;
  }

  async function applyImport(parsed: unknown, signedIn: boolean): Promise<void> {
    const scope = captureScope();
    if (!scopeWritable(scope)) {
      setStorageNote("Could not import because the account changed.");
      return;
    }
    let remote: Awaited<ReturnType<typeof fetchAccountSnapshot>> = null;
    if (signedIn) {
      remote = await fetchAccountSnapshot();
      if (!remote) {
        setStorageNote("Could not import because the account could not be read.");
        return;
      }
      if (!scopeWritable(scope)) {
        setStorageNote("Could not import because the account changed.");
        return;
      }
    }
    const result = await importGuestData(scope.db, parsed);
    if (!result.ok) {
      setStorageNote(result.error);
      return;
    }
    announceLibraryChange(scope.userId);
    if (signedIn && remote) {
      await writeImportTombstones(scope.db, remote, {
        texts: result.textIds,
        lookups: result.lookupIds,
        contexts: result.contextIds,
      });
    }
    const rows = await listTexts(scope.db);
    setTexts(rows);
    applyPreferencesToUi(readPreferences(), true);
    if (rows.length > 0) {
      setActiveId(rows[rows.length - 1]!.id);
      setShowForm(false);
    } else {
      setActiveId(null);
      setShowForm(true);
    }
    setLookup(null);

    let note = importNote(result);
    if (signedIn) {
      try {
        await syncNow(true, captureScope());
        note = `${note} Replaced the account with this file.`;
      } catch {
        note = `${note} Could not sync to your account.`;
      }
    }
    setStorageNote(note);
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (session?.user) {
        importPendingRef.current = parsed;
        setShowImportPrompt(true);
        return;
      }
      await applyImport(parsed, false);
    } catch {
      setStorageNote("Could not read that import file.");
    }
  }

  async function confirmImportReplace() {
    const parsed = importPendingRef.current;
    importPendingRef.current = null;
    setShowImportPrompt(false);
    if (!parsed) return;
    const scope = captureScope();
    await enqueueAccountWork(async () => {
      if (!scopeWritable(scope)) {
        setStorageNote("Could not import because the account changed.");
        return;
      }
      try {
        await applyImport(parsed, true);
      } catch {
        setStorageNote("Could not import that file.");
      }
    });
  }

  const selected = findByCode(draftLanguage);
  const reading = Boolean(activeText && !showForm);
  const isLoggedIn = Boolean(session?.user);

  if (!ready) {
    return (
      <div className="app">
        <header className="site-header">
          <h1 className="brand">
            <BrandMark className="brand__mark" />
            <span>Glossamer</span>
          </h1>
        </header>
        <p className="field__hint" style={{ padding: "1.5rem" }}>
          Loading saved texts…
        </p>
      </div>
    );
  }

  return (
    <div className="app">
      {loginGuestCounts ? (
        <LoginSyncDialog
          open={showLoginSyncPrompt}
          guestCounts={loginGuestCounts}
          onBring={() => {
            void handleLoginBringGuest();
          }}
          onDiscard={() => {
            void handleLoginDiscardGuest();
          }}
          onCancel={() => {
            void handleLoginCancelGuest();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={showImportPrompt}
        title="Replace account data?"
        body="This replaces the texts, lookup history, and context sentences in your account with this file. Anything in the account that is not in the file is deleted. Preferences in the file are saved too."
        confirmLabel="Replace account"
        danger
        onConfirm={() => {
          void confirmImportReplace();
        }}
        onCancel={() => {
          importPendingRef.current = null;
          setShowImportPrompt(false);
        }}
      />
      <ConfirmDialog
        open={showClearBrowserPrompt}
        title="Clear browser data?"
        body="This permanently removes texts, lookup history, and context sentences stored in this browser. Language and highlighting return to the defaults. Export first if you want a backup."
        confirmLabel="Clear browser data"
        danger
        onConfirm={() => {
          void confirmClearBrowser();
        }}
        onCancel={() => setShowClearBrowserPrompt(false)}
      />
      <ConfirmDialog
        open={showClearAccountPrompt}
        title="Clear account data?"
        body="This removes texts, lookup history, and context sentences from your account and from this browser. Language and highlighting return to the defaults and are not uploaded again until you change them. Your login stays open."
        confirmLabel="Clear account data"
        danger
        onConfirm={() => {
          void confirmClearAccountData();
        }}
        onCancel={() => setShowClearAccountPrompt(false)}
      />
      <ConfirmDialog
        open={showCloseAccountPrompt}
        title="Close account?"
        body="This permanently deletes your Glossamer account and personal data on the server, and clears account data in this browser. Language and highlighting return to the defaults. You can sign in again later with the same provider, but it will be a new empty account."
        confirmLabel="Close account"
        danger
        onConfirm={() => {
          void confirmCloseAccount();
        }}
        onCancel={() => setShowCloseAccountPrompt(false)}
      />
      <ConfirmDialog
        open={showRemoveTextPrompt}
        title="Remove this text?"
        body={
          activeText
            ? `“${activeText.title}” will be removed from this browser${session?.user ? " and your account" : ""}. Lookup history and context sentences for this language stay, including ones from other texts.`
            : "This text will be removed."
        }
        confirmLabel="Remove text"
        danger
        onConfirm={() => {
          void confirmRemoveActiveText();
        }}
        onCancel={() => setShowRemoveTextPrompt(false)}
      />
      <header className="site-header">
        <h1 className="brand">
          <BrandMark className="brand__mark" />
          <span>Glossamer</span>
        </h1>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn--quiet header-info header-defs-toggle"
            aria-pressed={defsVisible}
            aria-controls="definitions-panel"
            aria-label={
              defsVisible ? "Hide definitions" : "Show definitions"
            }
            onClick={() => setDefsOpen((open) => !open)}
          >
            <span className="header-info__glyph" aria-hidden="true">
              <svg
                className="header-defs-toggle__icon"
                viewBox="0 0 16 16"
                width="12"
                height="12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M8 3.5v9.25" />
                <path d="M8 3.5C6.2 2.6 3.8 2.7 2.5 3.4v8.3c1.5-.8 3.8-.9 5.5.1" />
                <path d="M8 3.5c1.8-.9 4.2-.8 5.5-.1v8.3c-1.5-.8-3.8-.9-5.5.1" />
              </svg>
            </span>
          </button>
          {reading ? (
            <button
              type="button"
              className="btn btn--quiet header-info"
              aria-pressed={showWordSearch}
              aria-controls="definitions-panel"
              aria-label={
                showWordSearch ? "Close word search" : "Search for a word"
              }
              onClick={() => {
                if (showWordSearch) {
                  setShowWordSearch(false);
                  return;
                }
                setDefsOpen(true);
                setShowWordSearch(true);
                setTryAlternativeSeed(null);
              }}
            >
              <span className="header-info__glyph" aria-hidden="true">
                <svg
                  className="header-search__icon"
                  viewBox="0 0 16 16"
                  width="12"
                  height="12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="7" cy="7" r="4.25" />
                  <path d="M10.25 10.25 13.5 13.5" />
                </svg>
              </span>
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn--quiet header-info"
            aria-pressed={showInfo}
            aria-label={showInfo ? "Close info" : "About Glossamer"}
            onClick={() => {
              if (showInfo) closeInfo();
              else openInfo();
            }}
          >
            <span className="header-info__glyph" aria-hidden="true">
              i
            </span>
          </button>
          <button
            type="button"
            className="btn btn--quiet header-info"
            aria-pressed={showLegal}
            aria-label={showLegal ? "Close legal notice" : "Legal notice"}
            onClick={() => {
              if (showLegal) closeLegal();
              else openLegal();
            }}
          >
            <span
              className="header-info__glyph header-info__glyph--scales"
              aria-hidden="true"
            >
              ⚖
            </span>
          </button>
          <AuthControls
            ref={authControlsRef}
            githubConfigured={oauth.github}
            googleConfigured={oauth.google}
            onSignOutRequest={requestSignOut}
          />
          <button
            type="button"
            className="btn btn--quiet header-menu__trigger"
            popoverTarget={menuId}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-label="Open menu"
          >
            <span className="header-menu__icon" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </button>
          <div
            ref={menuRef}
            id={menuId}
            popover="auto"
            className="header-menu"
            aria-label="App menu"
            onToggle={(event: ToggleEvent<HTMLDivElement>) => {
              setMenuOpen(event.newState === "open");
            }}
          >
            <button
              type="button"
              className="header-menu__item"
              aria-pressed={highlighting}
              onClick={toggleHighlighting}
            >
              {highlighting ? "Don't highlight" : "Highlight"}
            </button>
            <button
              type="button"
              className="header-menu__item"
              onClick={() => {
                void handleExport();
              }}
            >
              Export
            </button>
            <button
              type="button"
              className="header-menu__item"
              onClick={() => {
                closeMenu();
                importInputRef.current?.click();
              }}
            >
              Import
            </button>
            {isLoggedIn ? (
              <>
                <button
                  type="button"
                  className="header-menu__item"
                  onClick={() => {
                    closeMenu();
                    setShowClearAccountPrompt(true);
                  }}
                >
                  Clear data
                </button>
                <button
                  type="button"
                  className="header-menu__item"
                  onClick={() => {
                    closeMenu();
                    setShowCloseAccountPrompt(true);
                  }}
                >
                  Close account
                </button>
                {!sessionPending ? (
                  <button
                    type="button"
                    className="header-menu__item header-menu__item--auth"
                    onClick={() => {
                      closeMenu();
                      void requestSignOut();
                    }}
                  >
                    Log out
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="header-menu__item"
                  onClick={() => {
                    closeMenu();
                    setShowClearBrowserPrompt(true);
                  }}
                >
                  Clear data
                </button>
                {!sessionPending ? (
                  <button
                    type="button"
                    className="header-menu__item header-menu__item--auth"
                    disabled={!oauth.github && !oauth.google}
                    title={
                      oauth.github || oauth.google
                        ? undefined
                        : "Add GitHub or Google OAuth credentials to .env.local"
                    }
                    onClick={() => {
                      closeMenu();
                      authControlsRef.current?.openLogin();
                    }}
                  >
                    Log in
                  </button>
                ) : null}
              </>
            )}
          </div>
          <input
            ref={importInputRef}
            id={importInputId}
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            onChange={(event) => {
              void handleImportFile(event);
            }}
          />
        </div>
      </header>

      {storageNote ? (
        <p className="storage-banner" role="status">
          {storageNote}{" "}
          {noteRetry ? (
            <button
              type="button"
              className="btn btn--quiet"
              onClick={() => {
                void retryParked();
              }}
            >
              Try again
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--quiet"
              onClick={() => setStorageNote(null)}
            >
              Dismiss
            </button>
          )}
        </p>
      ) : null}

      <div
        className={
          defsVisible ? "panels" : "panels panels--defs-closed"
        }
      >
        <section
          id="definitions-panel"
          className="panel panel--definition"
          aria-label="Definitions"
        >
          {!choosingLanguage ? (
            <div className="panel-defs__toolbar">
              <button
                type="button"
                className="btn btn--quiet info-panel__close panel-defs__close"
                aria-label="Hide definitions"
                onClick={() => setDefsOpen(false)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          ) : null}
          <div className="panel__body">
            {choosingLanguage ? (
              <div className="language-panel">
                <p className="language-panel__selected">
                  Selected:{" "}
                  <strong>{selected?.label ?? draftLanguageLabel}</strong>
                  <span className="language-list__sep" aria-hidden="true">
                    |
                  </span>
                  <span className="language-list__code">{draftLanguage}</span>
                </p>
                <LanguageList
                  listId={languageListId}
                  matches={matches}
                  value={draftLanguage}
                  activeIndex={activeIndex}
                  loading={!languages && !loadError}
                  query={languageQuery}
                  onHover={setActiveIndex}
                  onChoose={chooseLanguage}
                />
                {loadError ? (
                  <p className="field__hint" role="alert">
                    {loadError}
                  </p>
                ) : null}
              </div>
            ) : (
              <DefinitionPanel
                languageCode={activeText?.language ?? ""}
                languageLabel={activeText?.languageLabel ?? ""}
                lookup={lookup}
                loading={lookupLoading}
                history={history}
                tryAlternativeSeed={tryAlternativeSeed}
                showWordSearch={showWordSearch}
                onOpenLemma={(word) => {
                  void handleOpenLemma(word);
                }}
                onRetry={() => {
                  void handleRetry();
                }}
                onTryAlternative={(word) => {
                  void handleTryAlternative(word);
                }}
                onWordSearch={(word) => {
                  void handleWordSearch(word);
                }}
                onSelectHistory={(row) => {
                  void handleSelectHistory(row);
                }}
                onDeleteHistory={(row) => {
                  void handleDeleteHistory(row);
                }}
                onBackToHistory={() => {
                  if (lookup) setStashedLookup(lookup);
                  setLookup(null);
                  setTryAlternativeSeed(null);
                  setShowWordSearch(false);
                }}
                onBackToPrevious={
                  stashedLookup
                    ? () => {
                        setLookup(stashedLookup);
                        setStashedLookup(null);
                      }
                    : null
                }
                onCloseWordSearch={() => setShowWordSearch(false)}
              />
            )}
          </div>
          {reading && lookup?.status === "found" ? (
            <DefinitionAttribution />
          ) : null}
        </section>

        <section
          className="panel panel--reader"
          aria-label={
            showInfo ? "About Glossamer" : showLegal ? "Legal notice" : "Text"
          }
        >
          {showOverlay ? (
            <div className="info-panel__toolbar">
              <button
                type="button"
                className="btn btn--quiet info-panel__close"
                aria-label="Close"
                onClick={() => {
                  if (showInfo) closeInfo();
                  else closeLegal();
                }}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          ) : null}
          {!showOverlay ? (
            <div className="reader-toolbar">
              {texts.length > 0 ? (
                <>
                  <div className="reader-switcher" ref={textSwitcherRef}>
                    <button
                      type="button"
                      ref={textSwitcherTriggerRef}
                      id={textSwitcherId}
                      className="reader-switcher__trigger"
                      aria-haspopup="menu"
                      aria-expanded={textSwitcherOpen}
                      aria-controls={textSwitcherMenuId}
                      title={
                        showForm
                          ? undefined
                          : activeText
                            ? `${activeText.title} (${activeText.languageLabel})`
                            : undefined
                      }
                      onClick={() => {
                        setTextSwitcherOpen((open) => !open);
                      }}
                    >
                      <span className="reader-switcher__label">
                        {showForm
                          ? "Back to a text…"
                          : activeText
                            ? `${activeText.title} (${activeText.languageLabel})`
                            : "Open text"}
                      </span>
                      <span
                        className="reader-switcher__chevron"
                        aria-hidden="true"
                      >
                        <svg
                          viewBox="0 0 16 16"
                          width="12"
                          height="12"
                          focusable="false"
                        >
                          <path
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.25"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M3.5 5.5 8 10l4.5-4.5"
                          />
                        </svg>
                      </span>
                    </button>
                    {textSwitcherOpen
                      ? createPortal(
                          <div
                            ref={textSwitcherMenuRef}
                            id={textSwitcherMenuId}
                            className="reader-switcher__menu"
                            role="menu"
                            aria-labelledby={textSwitcherId}
                            style={{
                              top: textSwitcherMenuPos.top,
                              left: textSwitcherMenuPos.left,
                              width: textSwitcherMenuPos.width,
                            }}
                          >
                            {texts.map((text) => (
                              <button
                                key={text.id}
                                type="button"
                                role="menuitem"
                                className="reader-switcher__item"
                                aria-current={
                                  !showForm && text.id === activeId
                                    ? "true"
                                    : undefined
                                }
                                onClick={() => {
                                  setActiveId(text.id);
                                  setShowForm(false);
                                  setTextSwitcherOpen(false);
                                }}
                              >
                                {text.title} ({text.languageLabel})
                              </button>
                            ))}
                          </div>,
                          document.body,
                        )
                      : null}
                  </div>
                  <button
                    type="button"
                    className="btn btn--quiet"
                    onClick={startNewText}
                  >
                    New text
                  </button>
                  {reading ? (
                    <button
                      type="button"
                      className="btn btn--quiet"
                      onClick={() => setShowRemoveTextPrompt(true)}
                    >
                      Remove text
                    </button>
                  ) : null}
                </>
              ) : null}
              {reading && pages.length > 1 ? (
                <div className="reader-pager">
                  {pageIndex > 0 ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() =>
                        setPageIndex((index) => Math.max(0, index - 1))
                      }
                    >
                      Previous
                    </button>
                  ) : null}
                  <span className="reader-meta">
                    Page {pageIndex + 1} of {pages.length}
                  </span>
                  {pageIndex < pages.length - 1 ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() =>
                        setPageIndex((index) =>
                          Math.min(pages.length - 1, index + 1),
                        )
                      }
                    >
                      Next
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="panel__body">
            {showInfo ? (
              <article className="info-panel" aria-labelledby="info-heading">
                <h2 id="info-heading" className="info-panel__title">
                  How to use Glossamer
                </h2>
                <p>
                  Choose a language, paste a passage, and open the reader. Click
                  any word to look it up.
                </p>
                <p>
                  See your lookup history for definitions that you found
                  previously.
                </p>
                <p>
                  <strong>Highlight / Don't highlight</strong>, in the menu,
                  toggles whether to mark each instance of the last word you
                  looked up.
                </p>
                <p>
                  When not logged in, everything is stored only in this browser.
                  A text may be up to {limitLabel}. After you log in, changes
                  are saved to your account. If this browser still has data from
                  before sign-in, you can bring it into the account once or
                  discard it. Logging out clears account data from this browser;
                  it stays on the server. The language you last used stays
                  on this browser.
                </p>
                <p>
                  From the menu, <strong>Clear data</strong> wipes browser
                  storage when logged out, or account data when logged in, and
                  returns language and highlighting to the defaults. Close
                  account deletes the account and does the same. Each asks for
                  confirmation first. Log out does not reset the language.
                </p>
                <p>
                  If you prefer not to log in, be aware that browsers may clear
                  local storage after a while without visits (e.g. Safari after
                  about seven days), so you might want to keep a backup:{" "}
                  <strong>Export</strong> downloads a JSON file with your saved
                  texts, lookup history, context sentences, and preferences.{" "}
                  <strong>Import</strong> replaces the data in this browser with
                  a previously exported file. When signed in, it asks first,
                  then replaces the account: rows that are not in the file are
                  deleted.
                </p>
                <p>
                  Definitions are fetched from{" "}
                  <a
                    href="https://api.wiktapi.dev"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Wiktapi
                  </a>
                  . Glossamer limits requests to that service to about{" "}
                  {WIKTAPI_RATE_PER_MINUTE} per minute so we don’t overload the
                  hosted API. If you look up many words in quick succession, a
                  lookup may need a short pause or ask you to try again.
                </p>
              </article>
            ) : showLegal ? (
              <article className="info-panel" aria-labelledby="legal-heading">
                <h2 id="legal-heading" className="info-panel__title">
                  Legal notice
                </h2>
                <h3 className="info-panel__subtitle">Definitions</h3>
                <p>
                  Dictionary definitions shown in Glossamer come from{" "}
                  <a
                    href="https://en.wiktionary.org/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Wiktionary
                  </a>
                  , and are available under the{" "}
                  <a
                    href="https://creativecommons.org/licenses/by-sa/4.0/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Creative Commons Attribution-ShareAlike 4.0 International
                  </a>{" "}
                  licence (CC BY-SA 4.0).
                </p>
                <p>
                  Under that licence you are free to share and adapt the
                  material, including commercially, as long as you give
                  appropriate credit, link to the licence, say if changes were
                  made, and distribute any adaptations under the same licence.
                </p>
                <p>
                  Glossamer uses{" "}
                  <a
                    href="https://kaikki.org/dictionary/rawdata.html"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Kaikki
                  </a>
                  's pre-processing of the Wiktionary data via Alex Lichter's{" "}
                  <a
                    href="https://wiktapi.dev/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Wiktapi
                  </a>{" "}
                  API.
                </p>
                <p></p>
                <h3 className="info-panel__subtitle">Fonts</h3>
                <p>
                  Glossamer uses{" "}
                  <a
                    href="https://fonts.google.com/specimen/Literata"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Literata
                  </a>{" "}
                  for Latin, Cyrillic, Greek, and Vietnamese text, and{" "}
                  <a
                    href="https://fonts.google.com/noto"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Noto
                  </a>{" "}
                  families for Arabic (Noto Naskh Arabic), Hebrew (Noto Serif
                  Hebrew), Devanagari (Noto Serif Devanagari), and Thai (Noto
                  Serif Thai). Those fonts are self-hosted with the app.
                  Chinese, Japanese, and Korean fall back to Noto / Source Han
                  or other serif faces installed on the device (full CJK
                  webfonts are too large to ship with the app).
                </p>
                <p>
                  Literata and Noto are licensed under the{" "}
                  <a
                    href="https://openfontlicense.org/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    SIL Open Font License 1.1
                  </a>
                  . Copyright notices are retained in the font files, and a copy
                  of the licence is included with the Glossamer source as{" "}
                  <code>licenses/OFL-1.1.txt</code>.
                </p>
              </article>
            ) : showForm ? (
              <form
                className="text-form"
                aria-labelledby={formTitleId}
                onSubmit={(event) => {
                  void handleSubmit(event);
                }}
              >
                <h3 id={formTitleId} className="visually-hidden">
                  Add a text
                </h3>

                <div className="field">
                  <label htmlFor="text-title">Title (optional)</label>
                  <input
                    id="text-title"
                    name="title"
                    type="text"
                    autoComplete="off"
                    maxLength={MAX_TITLE_CHARS}
                    value={draftTitle}
                    onChange={(event) => {
                      setDraftTitle(truncateTitle(event.target.value));
                      setFormError(null);
                    }}
                    placeholder={
                      draftLanguageLabel
                        ? `Untitled ${draftLanguageLabel}`
                        : "Untitled…"
                    }
                  />
                </div>

                <div className="field">
                  <label htmlFor={languageFieldId}>Language</label>
                  <input type="hidden" name="language" value={draftLanguage} />
                  <input
                    id={languageFieldId}
                    type="search"
                    role="combobox"
                    aria-expanded={true}
                    aria-controls={languageListId}
                    aria-autocomplete="list"
                    aria-activedescendant={
                      matches[activeIndex]
                        ? `${languageListId}-option-${activeIndex}`
                        : undefined
                    }
                    aria-describedby="language-hint"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Search by name or code…"
                    value={languageQuery}
                    onChange={(event) => setLanguageQuery(event.target.value)}
                    onKeyDown={handleLanguageKeyDown}
                  />
                  <p className="field__hint" id="language-hint">
                    Type a name or code. Press Enter or click a result to
                    choose it. A single match is only highlighted.
                  </p>
                </div>

                <div className="field">
                  <label htmlFor="text-content">Text</label>
                  <textarea
                    id="text-content"
                    name="content"
                    required
                    value={draftContent}
                    onChange={(event) => {
                      setDraftContent(event.target.value);
                      setFormError(null);
                    }}
                    aria-invalid={formError ? true : undefined}
                    aria-describedby={
                      formError
                        ? "storage-hint text-content-error"
                        : "storage-hint"
                    }
                    placeholder="Paste a passage…"
                  />
                  <p className="field__hint" id="storage-hint">
                    {!isLoggedIn
                      ? `Stored only in this browser (max ${limitLabel}). Browsers may clear storage after a period without visits. Use Export to keep a backup, or log in.`
                      : `Saved to your account (max ${limitLabel}).`}
                  </p>
                  {formError ? (
                    <p
                      className="field__hint"
                      id="text-content-error"
                      role="alert"
                    >
                      {formError}
                    </p>
                  ) : null}
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn--primary">
                    Open text
                  </button>
                  {activeText ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setShowForm(false);
                        setLanguageQuery("");
                        setFormError(null);
                      }}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </form>
            ) : activeText && currentPage ? (
              <ReaderPage
                content={currentPage.content}
                language={activeText.language}
                highlight={lastClicked}
                highlighting={highlighting}
                onWordClick={(word, startInPage) => {
                  void handleWordClick(word, startInPage);
                }}
              />
            ) : (
              <p className="field__hint">No text open yet.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
