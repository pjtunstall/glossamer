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
  WIKTAPI_RATE_PER_MINUTE,
} from "@/lib/config";
import { clearActiveDatabase, clearGuestDatabase } from "@/lib/db/clearAll";
import { addContextIfNew, listContextsForLemma } from "@/lib/db/contexts";
import { exportGuestData, importGuestData } from "@/lib/db/exportImport";
import {
  addLookup,
  deleteLookup,
  listLookupsForLanguage,
} from "@/lib/db/lookups";
import {
  countGuestData,
  guestHasData,
  mergeGuestIntoActiveDb,
  type GuestDataCounts,
} from "@/lib/db/mergeGuest";
import { setDbUser } from "@/lib/db/schema";
import { deleteText, listTexts, saveText, truncateTitle } from "@/lib/db/texts";
import type { LookupRow, TextRow } from "@/lib/db/types";
import { charLength } from "@/lib/charLength";
import { textLimitLabel } from "@/lib/formatSyncLimit";
import { textTooLongMessage } from "@/lib/limitMessages";
import { findExactCodeMatch, findExactLabelMatch } from "@/lib/languages/match";
import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
  type LanguageOption,
} from "@/lib/languages/types";
import { useLanguages } from "@/lib/languages/useLanguages";
import { reopenHistoryLookup } from "@/lib/lookup/reopenHistory";
import {
  openLemmaLink,
  runLookup,
  type LookupResult,
} from "@/lib/lookup/runLookup";
import { readPreferences, updatePreferences } from "@/lib/preferences";
import { requestPersistentStorage } from "@/lib/storagePersist";
import {
  deleteRemoteLookup,
  deleteRemoteText,
  pushPreferencesOnly,
  runAccountSync,
} from "@/lib/sync/runSync";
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
  const syncQueueRef = useRef(Promise.resolve());
  const previousUserIdRef = useRef<string | null>(null);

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
  const [storageNote, setStorageNote] = useState<string | null>(null);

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

  async function reloadTextsFromDb() {
    const rows = await listTexts();
    setTexts(rows);
    setActiveId((current) => {
      if (current && rows.some((row) => row.id === current)) return current;
      if (rows.length > 0) return rows[rows.length - 1]!.id;
      return null;
    });
    if (rows.length === 0) setShowForm(true);
  }

  function performSync(quiet = false): Promise<void> {
    const task = async () => {
      if (!session?.user) return;
      const result = await runAccountSync();
      const prefs = readPreferences();
      setHighlighting(prefs.highlighting);
      setDraftLanguage(prefs.language);
      setDraftLanguageLabel(prefs.languageLabel || prefs.language);
      await reloadTextsFromDb();
      if (!result.ok) {
        // Always surface size/quota failures; other sync errors stay quiet in background.
        if (!quiet || result.limitError) {
          setStorageNote(result.error ?? "Sync failed.");
        }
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
    };
    const queued = syncQueueRef.current.then(task, task);
    syncQueueRef.current = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  useEffect(() => {
    if (sessionPending) return;

    let cancelled = false;
    const userId = session?.user?.id ?? null;
    const previousUserId = previousUserIdRef.current;
    const justLoggedIn = Boolean(userId && userId !== previousUserId);

    async function load() {
      try {
        setDbUser(userId);
        previousUserIdRef.current = userId;

        const rows = await listTexts();
        if (cancelled) return;
        setTexts(rows);
        if (rows.length > 0) {
          setActiveId(rows[rows.length - 1]!.id);
          setShowForm(false);
        } else {
          setActiveId(null);
          setShowForm(true);
        }

        const prefs = readPreferences();
        setHighlighting(prefs.highlighting);

        if (justLoggedIn && userId) {
          const guestData = await guestHasData();
          if (guestData) {
            // One-time choice: bring guest rows into the account, or discard.
            setLoginGuestCounts(await countGuestData());
            setShowLoginSyncPrompt(true);
          } else {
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
      if (session?.user) void performSync(true);
    }
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  useEffect(() => {
    setActiveIndex(0);
  }, [languageQuery]);

  useEffect(() => {
    const selected = findByCode(draftLanguage);
    if (selected) setDraftLanguageLabel(selected.label);
  }, [draftLanguage, languages]);

  useEffect(() => {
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
    async function loadHistory() {
      try {
        const rows = await listLookupsForLanguage(activeText!.language);
        if (!cancelled) setHistory(rows);
      } catch {
        if (!cancelled) setHistory([]);
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [activeText?.id, activeText?.language, lookup]);

  function chooseLanguage(language: LanguageOption) {
    setDraftLanguage(language.code);
    setDraftLanguageLabel(language.label);
    setLanguageQuery(language.label);
    {
      const prefs = updatePreferences({
        language: language.code,
        languageLabel: language.label,
      });
      if (session?.user) void pushPreferencesOnly(prefs);
    }
  }

  useEffect(() => {
    // Wait for the full list so a temporary single hit while loading
    // (e.g. only "Any") is not committed.
    if (!languages) return;
    if (!languageQuery.trim() || matches.length !== 1) return;
    const only = matches[0];
    if (only.code === draftLanguage) return;
    chooseLanguage(only);
    // chooseLanguage closes over session; selection only depends on matches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [languages, matches, languageQuery, draftLanguage]);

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

  async function refreshHistory(language: string) {
    try {
      setHistory(await listLookupsForLanguage(language));
    } catch {
      // ignore
    }
  }

  async function contextsForLemma(
    language: string,
    lemma: string | null,
  ): Promise<string[]> {
    if (!lemma) return [];
    try {
      const rows = await listContextsForLemma(language, lemma);
      return rows.map((row) => row.sentence);
    } catch {
      return [];
    }
  }

  async function recordLookup(input: {
    language: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: "found" | "not_found";
  }): Promise<string[]> {
    try {
      await addLookup(input);
      if (input.status === "found" && input.lemma) {
        await addContextIfNew({
          language: input.language,
          lemma: input.lemma,
          sentence: input.sentence,
        });
      }
      await requestPersistentStorage();
      await refreshHistory(input.language);
      if (session?.user) void performSync(true);
      return contextsForLemma(input.language, input.lemma);
    } catch {
      // Storage failure shouldn’t block the definition view.
      return [];
    }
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

    let stored = saved;
    try {
      const result = await saveText(saved);
      if (!result.ok) {
        setFormError(result.error.message);
        return;
      }
      stored = result.text;
    } catch {
      setFormError("Could not save the text in this browser.");
      return;
    }

    const prefs = updatePreferences({
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
    });
    setTexts((current) => [...current, stored]);
    setActiveId(stored.id);
    setShowInfo(false);
    setShowLegal(false);
    setShowForm(false);
    resetDraft();

    if (session?.user) {
      await pushPreferencesOnly(prefs);
      await performSync(true);
    }
  }

  async function confirmRemoveActiveText() {
    setShowRemoveTextPrompt(false);
    if (!activeId) return;
    const id = activeId;
    const removing = texts.find((text) => text.id === id);
    try {
      await deleteText(id);
      if (session?.user && removing?.synced_at) {
        void deleteRemoteText(id);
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
    const result = await runLookup(word, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: word,
      sentence,
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleOpenLemma(word: string) {
    if (!activeText || !lookup) return;
    setLookupLoading(true);
    const result = await openLemmaLink(lookup, word, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: lookup.surface,
      sentence: lastSentence,
      lemma: result.lemma,
      status: "found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleRetry() {
    if (!lastClicked || !activeText || !currentPage) return;
    // Retry without a precise offset — reuse last sentence if any.
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const result = await runLookup(lastClicked, activeText.language);
    setLookupLoading(false);
    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: lastClicked,
      sentence: lastSentence,
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleTryAlternative(word: string) {
    if (!activeText) return;
    const trimmed = word.trim();
    if (!trimmed) return;
    setShowWordSearch(false);
    setTryAlternativeSeed(trimmed);
    setLookupLoading(true);
    const result = await runLookup(trimmed, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup({
        ...result,
        surface: lastClicked ?? result.surface,
      });
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: trimmed,
      sentence: lastSentence,
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({
      ...result,
      surface: lastClicked ?? result.surface,
      contexts,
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
    const result = await runLookup(trimmed, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: trimmed,
      sentence: "",
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleSelectHistory(row: LookupRow) {
    setShowWordSearch(false);
    setLastClicked(row.surface);
    setLastSentence(row.sentence);
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const result = await reopenHistoryLookup(row);
    setLookup(result);
    setLookupLoading(false);
  }

  async function handleDeleteHistory(row: LookupRow) {
    try {
      await deleteLookup(row.id);
      if (session?.user && row.synced_at) {
        void deleteRemoteLookup(row.id);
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
    const prefs = updatePreferences({ highlighting: next });
    if (session?.user) void pushPreferencesOnly(prefs);
  }

  async function handleLoginBringGuest() {
    setShowLoginSyncPrompt(false);
    setLoginGuestCounts(null);

    if (await guestHasData()) {
      try {
        const merged = await mergeGuestIntoActiveDb();
        if (!merged.ok) {
          setStorageNote(merged.error);
        } else {
          await reloadTextsFromDb();
          setStorageNote(
            `Moved ${merged.counts.texts} texts, ${merged.counts.lookups} lookups, and ${merged.counts.contexts} context sentences into this account.`,
          );
        }
      } catch {
        setStorageNote("Could not move data from before sign-in.");
      }
    }

    await performSync();
  }

  async function handleLoginDiscardGuest() {
    setShowLoginSyncPrompt(false);
    setLoginGuestCounts(null);

    try {
      await clearGuestDatabase();
      setStorageNote("Discarded browser data from before sign-in.");
    } catch {
      setStorageNote("Could not discard browser data.");
    }

    await performSync(true);
  }

  async function handleLoginCancelGuest() {
    // Abort sign-in: leave guest data alone, do not sync, sign out.
    setShowLoginSyncPrompt(false);
    setLoginGuestCounts(null);
    const userId = session?.user?.id ?? null;
    if (userId) {
      setDbUser(userId);
      try {
        await clearActiveDatabase();
      } catch {
        // Still sign out.
      }
    }
    try {
      await signOut();
    } catch {
      setStorageNote("Could not cancel sign-in.");
    }
  }

  async function requestSignOut() {
    const userId = session?.user?.id ?? null;
    if (userId) {
      setDbUser(userId);
      // Finish uploading before wiping the local account copy. Remote stays.
      try {
        await pushPreferencesOnly(readPreferences());
        await performSync(true);
      } catch {
        // Still sign out; local clear / remote may be incomplete.
      }
      try {
        await clearActiveDatabase();
      } catch {
        // Still sign out even if clearing fails.
      }
    }
    try {
      await signOut();
    } catch {
      setStorageNote("Could not sign out.");
    }
  }

  async function confirmClearBrowser() {
    setShowClearBrowserPrompt(false);
    try {
      await clearGuestDatabase();
      await reloadTextsFromDb();
      setStorageNote("Cleared all data stored in this browser.");
    } catch {
      setStorageNote("Could not clear browser data.");
    }
  }

  async function confirmClearAccountData() {
    setShowClearAccountPrompt(false);
    try {
      const response = await fetch("/api/account/data", { method: "DELETE" });
      if (!response.ok) {
        setStorageNote("Could not clear account data on the server.");
        return;
      }
      await clearActiveDatabase();
      await reloadTextsFromDb();
      setStorageNote("Cleared account data from this browser and the server.");
    } catch {
      setStorageNote("Could not clear account data.");
    }
  }

  async function confirmCloseAccount() {
    setShowCloseAccountPrompt(false);
    try {
      await clearActiveDatabase();
      const result = await deleteUser();
      if (result.error) {
        setStorageNote(
          result.error.message ||
            "Could not close the account. Try signing in again, then retry.",
        );
        return;
      }
      setStorageNote("Account closed and personal data removed.");
    } catch {
      setStorageNote(
        "Could not close the account. Try signing in again, then retry.",
      );
    }
  }

  async function handleExport() {
    closeMenu();
    try {
      const data = await exportGuestData();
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

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const result = await importGuestData(parsed);
      if (!result.ok) {
        setStorageNote(result.error);
        return;
      }
      const rows = await listTexts();
      setTexts(rows);
      const prefs = readPreferences();
      setDraftLanguage(prefs.language);
      setDraftLanguageLabel(prefs.languageLabel || prefs.language);
      setHighlighting(prefs.highlighting);
      if (rows.length > 0) {
        setActiveId(rows[rows.length - 1]!.id);
        setShowForm(false);
      } else {
        setActiveId(null);
        setShowForm(true);
      }
      setLookup(null);

      let note = `Imported ${result.texts} texts, ${result.lookups} lookups, ${result.contexts} contexts.`;
      if (session?.user) {
        try {
          await pushPreferencesOnly(readPreferences());
          await performSync(true);
          note = `${note} Synced to your account.`;
        } catch {
          note = `${note} Could not sync to your account.`;
        }
      }
      setStorageNote(note);
    } catch {
      setStorageNote("Could not read that import file.");
    }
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
        open={showClearBrowserPrompt}
        title="Clear browser data?"
        body="This permanently removes texts, lookup history, and context sentences stored in this browser. Export first if you want a backup."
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
        body="This removes texts, lookup history, and context sentences from your account and from this browser. Your login stays open."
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
        body="This permanently deletes your Glossamer account and personal data on the server, and clears account data in this browser. You can sign in again later with the same provider, but it will be a new empty account."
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
            ? `“${activeText.title}” will be removed from this browser${session?.user ? " and your account" : ""}. Lookup history for other texts is kept.`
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
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => setStorageNote(null)}
          >
            Dismiss
          </button>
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
                  it stays on the server.
                </p>
                <p>
                  From the menu, <strong>Clear data</strong> wipes browser
                  storage when logged out, or account data when logged in. Close
                  account deletes the account. Each asks for confirmation first.
                </p>
                <p>
                  If you prefer not to log in, be aware that browsers may clear
                  local storage after a while without visits (e.g. Safari after
                  about seven days), so you might want to keep a backup:{" "}
                  <strong>Export</strong> downloads a JSON file with your saved
                  texts, lookup history, context sentences, and preferences.{" "}
                  <strong>Import</strong> replaces the data in this browser with
                  a previously exported file; when signed in, it's also synced
                  to your account.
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
                    Type a name or code — selects when one match remains, or
                    press Enter / click a result in the other panel.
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
