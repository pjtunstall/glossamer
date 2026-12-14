"use client";

import type { GuestDataCounts } from "@/components/SyncDialogs";
import { useSession } from "@/lib/auth-client";
import { charLength } from "@/lib/charLength";
import { MAX_TEXT_CHARS } from "@/lib/config";
import { cleanupLegacyUserDb } from "@/lib/db/guestDb";
import {
  LIBRARY_CHANNEL,
  acceptsLibrarySignal,
  announceLibraryChange,
  libraryTabId,
  type LibrarySignal,
} from "@/lib/db/tabSignal";
import { textEditKind } from "@/lib/db/textEdit";
import { truncateTitle } from "@/lib/db/titles";
import { textTooLongMessage } from "@/lib/limitMessages";
import { clearDefineCache } from "@/lib/lookup/fetchDefine";
import { isNewAccountSession } from "@/lib/sessionRecent";
import { applyPalette, type PaletteId } from "@/lib/palette";
import { useRealtime } from "@upstash/realtime/client";
import {
  isLibraryChanged,
  PASSAGE_CHANGED,
  reloadForLibraryEvent,
  userChannel,
  type LibraryChanged,
} from "@/lib/realtime/libraryChannel";
import { sessionRefetchForStreamStatus } from "@/lib/realtime/streamRetry";
import { createAccountStore } from "@/lib/store/accountStore";
import {
  adoptLegacyGuestPalette,
  cacheBootPreferences,
  defaultUserPreferences,
  readGuestPreferences,
} from "@/lib/store/guestPreferences";
import { countGuestData, createGuestStore } from "@/lib/store/guestStore";
import type { LibraryStore } from "@/lib/store/LibraryStore";
import type { LookupPage, TextItem, UserPreferences } from "@/lib/store/types";
import {
  passageHref,
  parseReaderPath,
  readerUrlFix,
} from "@/lib/readerPath";
import { paginateText } from "@/lib/text/paginate";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { followTextRemoval } from "./followTextRemoval";
import type { LoadNote } from "./LoadingScreen";
import type { ChromeApi } from "./useChrome";
import { useDraft } from "./useDraft";
import type { StorageNoteApi } from "./useStorageNote";

export type RemoteLibrarySink = {
  onTextMissing: () => void;
  onHistory: (page: LookupPage) => void;
  /** Newest page only. Leave the list in place when that page is unchanged. */
  onFocusHistory: (page: LookupPage) => void;
  /**
   * Generation for this language's history list. A delete bumps it so a page
   * fetched earlier is not applied.
   */
  historyGeneration: (language: string) => number;
};

type UseLibraryOptions = {
  note: StorageNoteApi;
  chrome: ChromeApi;
  remoteLibrary: RefObject<RemoteLibrarySink | null>;
};

const FOCUS_REFRESH_INTERVAL_MS = 30_000;

export function useLibrary({ note, chrome, remoteLibrary }: UseLibraryOptions) {
  const {
    data: session,
    isPending: sessionPending,
    refetch: refetchSession,
  } = useSession();
  const userId = session?.user?.id ?? null;
  const store = useMemo<LibraryStore>(
    () => (userId ? createAccountStore(userId) : createGuestStore()),
    [userId],
  );

  const storeRef = useRef<LibraryStore>(store);
  const previousUserIdRef = useRef<string | null | undefined>(undefined);
  const pathname = usePathname();
  const router = useRouter();
  const route = parseReaderPath(pathname);
  const pathnameRef = useRef(pathname);
  const activeIdRef = useRef<string | null>(null);
  const pageIndexRef = useRef(0);
  const showFormRef = useRef(true);
  const lastFocusRefreshAtRef = useRef(0);
  const editBaseUpdatedAtRef = useRef<number | null>(null);
  const streamWasDownRef = useRef(true);
  const openLanguageRef = useRef<string | null>(null);
  // Bumped when a delete starts and when it succeeds, so a text list fetched
  // earlier cannot paint that row again after the reader has dropped it.
  const listGenerationRef = useRef(0);
  const pendingDeletesRef = useRef(new Set<string>());
  const deleteAttemptRef = useRef(new Map<string, number>());

  const initialPrefs = useMemo(() => {
    const palette = adoptLegacyGuestPalette();
    return { ...readGuestPreferences(), palette };
  }, []);

  const [ready, setReady] = useState(false);
  const [loadNote, setLoadNote] = useState<LoadNote | null>("checking");
  const [texts, setTexts] = useState<TextItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);
  const [highlighting, setHighlighting] = useState(initialPrefs.highlighting);
  const [palette, setPalette] = useState<PaletteId>(initialPrefs.palette);
  const [showSignInSyncPrompt, setShowSignInSyncPrompt] = useState(false);
  const [signInGuestCounts, setSignInGuestCounts] =
    useState<GuestDataCounts | null>(null);
  const [showRemoveTextPrompt, setShowRemoveTextPrompt] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formAnchor, setFormAnchor] = useState<{
    id: string | null;
    page: number;
  } | null>(null);
  const [pendingNav, setPendingNav] = useState<{
    href: string;
    from: string;
  } | null>(null);

  useLayoutEffect(() => {
    applyPalette(initialPrefs.palette);
  }, [initialPrefs.palette]);

  useLayoutEffect(() => {
    pathnameRef.current = pathname;
    storeRef.current = store;
    activeIdRef.current = activeId;
    pageIndexRef.current = pageIndex;
    showFormRef.current = showForm;
    openLanguageRef.current =
      texts.find((text) => text.id === activeId)?.language ?? null;
  }, [pathname, store, activeId, pageIndex, showForm, texts]);

  function go(href: string, history: "push" | "replace") {
    const from = pathnameRef.current;
    if (href === from) {
      setPendingNav(null);
      return;
    }
    setPendingNav({ href, from });
    const options = { scroll: false };
    if (history === "replace") router.replace(href, options);
    else router.push(href, options);
  }

  function anchorForm() {
    setFormAnchor({
      id: activeIdRef.current,
      page: pageIndexRef.current + 1,
    });
  }

  async function persistPreferences(
    patch: Partial<UserPreferences>,
    targetStore: LibraryStore = storeRef.current,
  ) {
    const result = await targetStore.savePreferences(patch);
    if (!result.ok && storeRef.current === targetStore) {
      note.setStorageNote(result.error.message);
    }
  }

  const draft = useDraft({
    initialPrefs,
    onLanguageCommitted(language, languageLabel) {
      void persistPreferences({ language, languageLabel });
    },
  });

  const activeText = texts.find((text) => text.id === activeId) ?? null;

  const pages = useMemo(() => {
    if (!activeText) return [];
    return paginateText(activeText.content, activeText.language);
  }, [activeText]);

  const routePageCount = useMemo(() => {
    const parsed = parseReaderPath(pathname);
    if (parsed.kind !== "passage") return 0;
    const text = texts.find((row) => row.id === parsed.id);
    if (!text) return 0;
    if (text.id === activeId) return pages.length;
    return paginateText(text.content, text.language).length;
  }, [pathname, texts, activeId, pages.length]);

  const [pagedTextId, setPagedTextId] = useState(activeId);

  const currentPage = pages[pageIndex] ?? null;
  const isSignedIn = Boolean(userId);

  function applyPreferencesToUi(prefs: UserPreferences, forceDraft = false) {
    setHighlighting(prefs.highlighting);
    setPalette(prefs.palette);
    applyPalette(prefs.palette);
    draft.applyLanguage(prefs, forceDraft || !showFormRef.current);
  }

  function noteUnauthorized(code: string) {
    if (code === "unauthorized") void refetchSession();
  }

  async function reloadTextsFromStore(targetStore: LibraryStore = storeRef.current) {
    const generation = listGenerationRef.current;
    const res = await targetStore.listTexts();
    if (!res.ok) {
      if (storeRef.current === targetStore) noteUnauthorized(res.error.code);
      return null;
    }
    if (storeRef.current !== targetStore) return null;
    if (generation !== listGenerationRef.current) return null;
    const pending = pendingDeletesRef.current;
    const rows =
      pending.size === 0
        ? res.value
        : res.value.filter((row) => !pending.has(row.id));
    setTexts(rows);
    setActiveId((current) => {
      if (current && rows.some((row) => row.id === current)) return current;
      if (rows.length > 0) return rows[rows.length - 1]!.id;
      return null;
    });
    if (rows.length === 0) setShowForm(true);
    return rows;
  }

  function choosePalette(id: PaletteId) {
    setPalette(id);
    applyPalette(id);
    void persistPreferences({ palette: id });
  }

  function toggleHighlighting() {
    const next = !highlighting;
    setHighlighting(next);
    void persistPreferences({ highlighting: next });
  }

  function showServerPassage(text: TextItem) {
    setTexts((current) => {
      const kept = current.filter((row) => row.id !== text.id);
      return [...kept, text].sort((a, b) => a.created_at - b.created_at);
    });
    setActiveId(text.id);
    setPageIndex(0);
    setEditingId(null);
    editBaseUpdatedAtRef.current = null;
    setFormAnchor(null);
    setShowForm(false);
    draft.resetDraft();
    go(passageHref(text.id, 1), "replace");
    note.setStorageNote(PASSAGE_CHANGED);
  }

  function startNewText() {
    setEditingId(null);
    editBaseUpdatedAtRef.current = null;
    draft.resetDraft();
    anchorForm();
    chrome.closeReaderNotices();
    chrome.setShowWordSearch(false);
    setShowForm(true);
  }

  function startEditText() {
    if (!activeText) return;
    draft.beginEdit(activeText);
    editBaseUpdatedAtRef.current = activeText.updated_at;
    setEditingId(activeText.id);
    anchorForm();
    chrome.closeReaderNotices();
    chrome.setShowWordSearch(false);
    setShowForm(true);
  }

  function cancelDraft() {
    setEditingId(null);
    editBaseUpdatedAtRef.current = null;
    setFormAnchor(null);
    setShowForm(false);
    draft.setLanguageQuery("");
    draft.setFormError(null);
  }

  function finishSavedText(stored: TextItem, targetStore: LibraryStore) {
    setTexts((current) => {
      const without = current.filter((row) => row.id !== stored.id);
      return [...without, stored].sort((a, b) => a.created_at - b.created_at);
    });
    setActiveId(stored.id);
    setPageIndex(0);
    setEditingId(null);
    editBaseUpdatedAtRef.current = null;
    setFormAnchor(null);
    chrome.closeReaderNotices();
    setShowForm(false);
    draft.resetDraft();
    go(
      passageHref(stored.id, 1),
      pathnameRef.current === "/" ? "replace" : "push",
    );
    void persistPreferences(
      { language: stored.language, languageLabel: stored.languageLabel },
      targetStore,
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.draftContent.trim();
    if (!content || !draft.draftLanguage) return;

    const contentChars = charLength(content);
    if (contentChars > MAX_TEXT_CHARS) {
      draft.setFormError(textTooLongMessage(contentChars));
      return;
    }

    const title = truncateTitle(draft.draftTitle.trim());
    const original = editingId
      ? texts.find((row) => row.id === editingId)
      : undefined;
    const targetStore = storeRef.current;

    async function saveAsNewText() {
      // The form already holds the passage. The id being edited belongs to
      // another library (signed out, or the row was removed), so write a new
      // text into the library that is active now.
      if (editingId) setEditingId(null);
      try {
        const result = await targetStore.createText({
          title,
          language: draft.draftLanguage,
          languageLabel: draft.draftLanguageLabel,
          content,
        });
        if (storeRef.current !== targetStore) return;
        if (!result.ok) {
          draft.setFormError(result.error.message);
          return;
        }
        announceLibraryChange(targetStore.userId);
        finishSavedText(result.value, targetStore);
      } catch {
        if (storeRef.current !== targetStore) return;
        draft.setFormError("Could not save the text.");
      }
    }

    if (original) {
      const kind = textEditKind(original, {
        title,
        language: draft.draftLanguage,
        languageLabel: draft.draftLanguageLabel,
        content,
      });
      if (kind === "noop") {
        setEditingId(null);
        setFormAnchor(null);
        setShowForm(false);
        draft.resetDraft();
        return;
      }

      try {
        const result = await targetStore.updateText(original.id, {
          title,
          language: draft.draftLanguage,
          languageLabel: draft.draftLanguageLabel,
          content,
          updated_at: editBaseUpdatedAtRef.current ?? original.updated_at,
        });
        if (storeRef.current !== targetStore) return;
        if (!result.ok) {
          if (result.error.code === "conflict" && result.error.text) {
            showServerPassage(result.error.text);
            return;
          }
          if (result.error.code === "not_found") {
            await saveAsNewText();
            return;
          }
          noteUnauthorized(result.error.code);
          draft.setFormError(result.error.message);
          return;
        }
        announceLibraryChange(targetStore.userId);
        finishSavedText(result.value, targetStore);
      } catch {
        if (storeRef.current !== targetStore) return;
        draft.setFormError("Could not save the text.");
      }
      return;
    }

    await saveAsNewText();
  }

  async function confirmRemoveActiveText() {
    setShowRemoveTextPrompt(false);
    if (!activeId) return;
    const id = activeId;
    const targetStore = storeRef.current;
    const removed = texts.find((row) => row.id === id);
    const updatedAt =
      editingId === id && editBaseUpdatedAtRef.current != null
        ? editBaseUpdatedAtRef.current
        : removed?.updated_at;
    const reopenId = activeId;
    const reopenForm = showForm;
    const reopenPage = pageIndexRef.current + 1;
    const attempt = (deleteAttemptRef.current.get(id) ?? 0) + 1;
    deleteAttemptRef.current.set(id, attempt);
    pendingDeletesRef.current.add(id);
    listGenerationRef.current += 1;

    // Close the dialog first, then take the passage off the screen before
    // deleteText returns. A slow account write used to leave it in place
    // until a later reload, including one that ran when the tab was focused.
    const remaining = texts.filter((row) => row.id !== id);
    setTexts((current) => current.filter((row) => row.id !== id));
    const follow = followTextRemoval(remaining, id, activeIdRef.current);
    if (follow.kind === "cleared") {
      setActiveId(null);
      startNewText();
    } else if (follow.kind === "opened") {
      setActiveId(follow.id);
      setShowForm(false);
    }

    function attemptIsCurrent(): boolean {
      return (
        deleteAttemptRef.current.get(id) === attempt &&
        storeRef.current === targetStore
      );
    }

    function restoreRemovedText() {
      if (!removed) return;
      setTexts((current) => {
        if (current.some((row) => row.id === removed.id)) return current;
        return [...current, removed].sort(
          (a, b) => a.created_at - b.created_at,
        );
      });
      setActiveId(reopenId);
      setPageIndex(reopenPage - 1);
      setShowForm(reopenForm);
      if (reopenForm) {
        setFormAnchor({ id: reopenId, page: reopenPage });
      } else {
        setFormAnchor(null);
      }
      go(passageHref(reopenId, reopenPage), "replace");
    }

    try {
      const del = await targetStore.deleteText(id, updatedAt);
      if (!attemptIsCurrent()) return;
      deleteAttemptRef.current.delete(id);
      pendingDeletesRef.current.delete(id);
      if (!del.ok) {
        if (del.error.code === "conflict" && del.error.text) {
          showServerPassage(del.error.text);
          return;
        }
        restoreRemovedText();
        noteUnauthorized(del.error.code);
        note.setStorageNote(del.error.message);
        return;
      }
      listGenerationRef.current += 1;
      announceLibraryChange(targetStore.userId);
    } catch {
      if (!attemptIsCurrent()) return;
      deleteAttemptRef.current.delete(id);
      pendingDeletesRef.current.delete(id);
      restoreRemovedText();
      note.setStorageNote("Could not remove that text.");
    }
  }

  useEffect(() => {
    if (sessionPending) return;

    let cancelled = false;
    const targetStore = store;
    const previousUserId = previousUserIdRef.current;
    const userChanged = userId !== previousUserId;
    const identitySwitched =
      previousUserId !== undefined && userId !== previousUserId;
    // An open draft is already on screen. After sign-out or an account
    // switch it no longer names a row in the library being loaded, so keep
    // the form and save it as a new text instead of closing it.
    const keepDraft = identitySwitched && showFormRef.current;
    const justSignedIn = Boolean(userId && userId !== previousUserId);
    const offerGuestBring =
      justSignedIn &&
      isNewAccountSession(session?.user?.createdAt, session?.session?.createdAt);

    if (userChanged) {
      clearDefineCache();
      pendingDeletesRef.current.clear();
      deleteAttemptRef.current.clear();
    }
    if (keepDraft) {
      setEditingId(null);
    }

    async function load() {
      try {
        if (userId) {
          setLoadNote("loading");
          void cleanupLegacyUserDb(userId);
        }

        const generation = listGenerationRef.current;
        const boot = await targetStore.bootstrap();
        if (cancelled || storeRef.current !== targetStore) return;
        if (generation !== listGenerationRef.current) return;

        previousUserIdRef.current = userId;

        if (!boot.ok) {
          note.setStorageNote(boot.error.message);
          return;
        }

        const pending = pendingDeletesRef.current;
        const rows =
          pending.size === 0
            ? boot.value.texts
            : boot.value.texts.filter((row) => !pending.has(row.id));
        const prefs = boot.value.preferences ?? defaultUserPreferences();

        if (!userId) {
          // Ensure boot palette key matches guest preferences after sign-out.
          cacheBootPreferences(prefs);
        }
        applyPreferencesToUi(prefs, userChanged && !keepDraft);

        setTexts(rows);
        const routeNow = parseReaderPath(pathnameRef.current);
        const routeId =
          routeNow.kind === "passage" &&
          rows.some((row) => row.id === routeNow.id)
            ? routeNow.id
            : null;
        if (keepDraft) {
          setShowForm(true);
          setActiveId(rows.length > 0 ? rows[rows.length - 1]!.id : null);
        } else if (userChanged) {
          if (rows.length > 0) {
            setActiveId(routeId ?? rows[rows.length - 1]!.id);
            setShowForm(false);
            setPageIndex(
              routeId && routeNow.kind === "passage"
                ? Math.max(0, routeNow.page - 1)
                : 0,
            );
          } else {
            setActiveId(null);
            setShowForm(true);
          }
        } else {
          setActiveId((current) => {
            if (routeId) return routeId;
            if (current && rows.some((row) => row.id === current)) return current;
            if (rows.length > 0) return rows[rows.length - 1]!.id;
            return null;
          });
          if (routeId && routeNow.kind === "passage") {
            setPageIndex(Math.max(0, routeNow.page - 1));
            setShowForm(false);
          }
          if (rows.length === 0) setShowForm(true);
        }

        if (offerGuestBring) {
          try {
            const counts = await countGuestData();
            if (cancelled || storeRef.current !== targetStore) return;
            if (counts.texts + counts.lookups + counts.contexts > 0) {
              setSignInGuestCounts(counts);
              setShowSignInSyncPrompt(true);
            }
          } catch {
            // IndexedDB unavailable — skip the bring prompt.
          }
        }
      } catch {
        if (!cancelled) {
          note.setStorageNote(
            userId
              ? "Could not load your account."
              : "Browser storage is unavailable — texts won’t persist across reloads.",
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
    // Re-run on auth identity only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionPending, userId, store]);

  async function reloadPreferences(targetStore: LibraryStore) {
    const res = await targetStore.readPreferences();
    if (!res.ok) {
      if (storeRef.current === targetStore) noteUnauthorized(res.error.code);
      return;
    }
    if (storeRef.current !== targetStore || !res.value) return;
    applyPreferencesToUi(res.value);
  }

  function historyGeneration(language: string): number {
    return remoteLibrary.current?.historyGeneration(language) ?? 0;
  }

  async function fetchOpenHistory(
    targetStore: LibraryStore,
    language: string,
  ): Promise<LookupPage | null> {
    const generation = historyGeneration(language);
    const historyRes = await targetStore.listLookups(language);
    if (storeRef.current !== targetStore) return null;
    if (historyGeneration(language) !== generation) return null;
    if (!historyRes.ok) {
      noteUnauthorized(historyRes.error.code);
      return null;
    }
    return historyRes.value;
  }

  async function reloadOpenHistory(
    targetStore: LibraryStore,
    rows: TextItem[],
    apply: "replace" | "focus" = "replace",
  ) {
    const open = rows.find((row) => row.id === activeIdRef.current);
    const sink = remoteLibrary.current;
    if (!open) {
      sink?.onTextMissing();
      return;
    }
    const page = await fetchOpenHistory(targetStore, open.language);
    if (!page || storeRef.current !== targetStore) return;
    const latest = remoteLibrary.current;
    if (apply === "focus") latest?.onFocusHistory(page);
    else latest?.onHistory(page);
  }

  async function catchUp(targetStore: LibraryStore) {
    const rows = await reloadTextsFromStore(targetStore);
    if (!rows || storeRef.current !== targetStore) return;
    await reloadOpenHistory(targetStore, rows);
    if (storeRef.current !== targetStore) return;
    await reloadPreferences(targetStore);
  }

  async function refreshOnFocus(targetStore: LibraryStore) {
    const rows = await reloadTextsFromStore(targetStore);
    if (!rows || storeRef.current !== targetStore) return;
    await reloadOpenHistory(targetStore, rows, "focus");
    if (storeRef.current !== targetStore) return;
    await reloadPreferences(targetStore);
  }

  function applyLibraryEvent(event: LibraryChanged) {
    const targetStore = storeRef.current;
    if (targetStore.kind !== "account") return;
    const plan = reloadForLibraryEvent(event, openLanguageRef.current);
    void (async () => {
      if (plan.texts) {
        const rows = await reloadTextsFromStore(targetStore);
        if (!rows || storeRef.current !== targetStore) return;
        if (plan.lookups) await reloadOpenHistory(targetStore, rows);
      } else if (plan.lookups) {
        const language = openLanguageRef.current;
        if (!language) return;
        const page = await fetchOpenHistory(targetStore, language);
        if (!page || storeRef.current !== targetStore) return;
        remoteLibrary.current?.onHistory(page);
      }
      if (storeRef.current !== targetStore || !plan.preferences) return;
      await reloadPreferences(targetStore);
    })();
  }

  const catchUpRef = useRef(catchUp);
  const refreshOnFocusRef = useRef(refreshOnFocus);
  const reloadTextsRef = useRef(reloadTextsFromStore);
  const fetchOpenHistoryRef = useRef(fetchOpenHistory);
  const refetchSessionRef = useRef(refetchSession);
  useLayoutEffect(() => {
    catchUpRef.current = catchUp;
    refreshOnFocusRef.current = refreshOnFocus;
    reloadTextsRef.current = reloadTextsFromStore;
    fetchOpenHistoryRef.current = fetchOpenHistory;
    refetchSessionRef.current = refetchSession;
  });

  const { status: streamStatus } = useRealtime({
    enabled: Boolean(userId),
    channels: userId ? [userChannel(userId)] : [],
    events: ["library.changed"],
    onData({ data }) {
      if (!isLibraryChanged(data)) return;
      applyLibraryEvent(data);
    },
  });

  const streamStatusRef = useRef(streamStatus);
  const sessionCheckedRef = useRef(false);

  useEffect(() => {
    const previous = streamStatusRef.current;
    streamStatusRef.current = streamStatus;
    if (!userId) {
      sessionCheckedRef.current = false;
      return;
    }
    const decision = sessionRefetchForStreamStatus(
      previous,
      streamStatus,
      sessionCheckedRef.current,
    );
    sessionCheckedRef.current = decision.checkedThisSeries;
    if (streamStatus === "disconnected" || streamStatus === "error") {
      streamWasDownRef.current = true;
      if (decision.refetch) void refetchSessionRef.current();
      return;
    }
    if (streamStatus === "connected" && streamWasDownRef.current) {
      streamWasDownRef.current = false;
      void catchUpRef.current(store);
    }
  }, [streamStatus, userId, store]);

  useEffect(() => {
    if (!userId) return;
    const targetStore = store;

    function maybeRefresh() {
      if (storeRef.current !== targetStore) return;
      if (showFormRef.current) return;
      const now = Temporal.Now.instant().epochMilliseconds;
      if (now - lastFocusRefreshAtRef.current < FOCUS_REFRESH_INTERVAL_MS) {
        return;
      }
      lastFocusRefreshAtRef.current = now;
      void refreshOnFocusRef.current(targetStore);
    }

    function onVisibilityChange() {
      if (document.visibilityState !== "visible") return;
      maybeRefresh();
      if (sessionCheckedRef.current) void refetchSessionRef.current();
    }

    window.addEventListener("focus", maybeRefresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", maybeRefresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [userId, store]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(LIBRARY_CHANNEL);
    channel.onmessage = (event: MessageEvent<LibrarySignal>) => {
      const targetStore = storeRef.current;
      if (!acceptsLibrarySignal(targetStore.userId, libraryTabId(), event.data)) {
        return;
      }
      void (async () => {
        const rows = await reloadTextsRef.current(targetStore);
        if (!rows || storeRef.current !== targetStore) return;
        const open = rows.find((row) => row.id === activeIdRef.current);
        const sink = remoteLibrary.current;
        if (!open) {
          sink?.onTextMissing();
          return;
        }
        const page = await fetchOpenHistoryRef.current(targetStore, open.language);
        if (!page || storeRef.current !== targetStore) return;
        remoteLibrary.current?.onHistory(page);
      })();
    };
    return () => channel.close();
  }, [remoteLibrary]);

  useLayoutEffect(() => {
    if (!ready) return;
    if (
      pendingNav &&
      pendingNav.href !== pathname &&
      pathname === pendingNav.from
    ) {
      return;
    }

    const parsed = parseReaderPath(pathname);
    const fix = readerUrlFix({
      route: parsed,
      showForm,
      textIds: texts.map((text) => text.id),
      activeId,
      activePage: pageIndex + 1,
      activePageCount: pages.length,
      routePageCount,
    });
    if (fix && fix !== pathname) router.replace(fix, { scroll: false });
  }, [
    ready,
    pathname,
    showForm,
    texts,
    activeId,
    pageIndex,
    pages.length,
    routePageCount,
    router,
    pendingNav,
  ]);

  useEffect(() => {
    if (!activeId || showForm || pages.length < 2) return;
    if (route.kind === "info" || route.kind === "legal") return;
    if (pageIndex > 0) router.prefetch(passageHref(activeId, pageIndex));
    if (pageIndex < pages.length - 1) {
      router.prefetch(passageHref(activeId, pageIndex + 2));
    }
  }, [activeId, pageIndex, pages.length, showForm, route.kind, router]);

  const holdForNav =
    pendingNav !== null &&
    pendingNav.href !== pathname &&
    pathname === pendingNav.from;
  if (pendingNav && !holdForNav) setPendingNav(null);

  let syncedFromRoute = false;
  if (
    !holdForNav &&
    route.kind === "passage" &&
    route.page >= 1 &&
    texts.some((text) => text.id === route.id)
  ) {
    const count = Math.max(1, routePageCount);
    const page = Math.min(route.page, count);
    const index = page - 1;
    syncedFromRoute = true;
    if (pagedTextId !== route.id) setPagedTextId(route.id);
    if (activeId !== route.id) setActiveId(route.id);
    if (pageIndex !== index) setPageIndex(index);
    if (
      showForm &&
      formAnchor &&
      (formAnchor.id !== route.id || formAnchor.page !== page)
    ) {
      setFormAnchor(null);
      setEditingId(null);
      setShowForm(false);
    }
  }

  if (!syncedFromRoute && activeId !== pagedTextId) {
    setPagedTextId(activeId);
    setPageIndex(0);
  } else if (
    !syncedFromRoute &&
    pages.length > 0 &&
    pageIndex >= pages.length
  ) {
    setPageIndex(pages.length - 1);
  }

  function openText(id: string) {
    setEditingId(null);
    editBaseUpdatedAtRef.current = null;
    setFormAnchor(null);
    setShowForm(false);
    if (id !== activeId) {
      setActiveId(id);
      setPageIndex(0);
      go(passageHref(id, 1), "push");
      return;
    }
    if (route.kind !== "passage" || route.id !== id) {
      go(passageHref(id, pageIndex + 1), "push");
    }
  }

  function showPage(index: number) {
    if (!activeId || pages.length === 0) return;
    const next = Math.max(0, Math.min(pages.length - 1, index));
    if (next === pageIndex && route.kind === "passage" && route.id === activeId) {
      return;
    }
    setPageIndex(next);
    go(passageHref(activeId, next + 1), "push");
  }

  return {
    ready,
    loadNote,
    sessionPending,
    isSignedIn,
    store,
    storeRef,
    texts,
    setTexts,
    activeId,
    setActiveId,
    showForm,
    setShowForm,
    activeText,
    pages,
    pageIndex,
    currentPage,
    highlighting,
    toggleHighlighting,
    palette,
    choosePalette,
    storageNote: note.storageNote,
    setStorageNote: note.setStorageNote,
    showSignInSyncPrompt,
    setShowSignInSyncPrompt,
    signInGuestCounts,
    setSignInGuestCounts,
    activeIdRef,
    showRemoveTextPrompt,
    setShowRemoveTextPrompt,
    startNewText,
    startEditText,
    openText,
    showPage,
    editingId,
    cancelDraft,
    confirmRemoveActiveText,
    handleSubmit,
    reloadTextsFromStore,
    applyPreferencesToUi,
    draft,
  };
}

export type LibraryModel = ReturnType<typeof useLibrary>;
