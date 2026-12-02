"use client";

import { useSession } from "@/lib/auth-client";
import { MAX_TEXT_CHARS } from "@/lib/config";
import { charLength } from "@/lib/charLength";
import { clearSyncErrors, hasParkedRows } from "@/lib/db/unsynced";
import { listLookupsForLanguage } from "@/lib/db/lookups";
import { countGuestData, guestHasData, type GuestDataCounts } from "@/lib/db/mergeGuest";
import { getActiveUserId, getDb, setDbUser } from "@/lib/db/schema";
import { captureScope, scopeWritable, type DbScope } from "@/lib/db/scope";
import {
  LIBRARY_CHANNEL,
  acceptsLibrarySignal,
  announceLibraryChange,
  libraryTabId,
  type LibrarySignal,
} from "@/lib/db/tabSignal";
import { textEditKind } from "@/lib/db/textEdit";
import {
  deleteText,
  listTexts,
  saveText,
  truncateTitle,
} from "@/lib/db/texts";
import type { TextRow } from "@/lib/db/types";
import { textTooLongMessage } from "@/lib/limitMessages";
import { clearDefineCache } from "@/lib/lookup/fetchDefine";
import { applyPalette, type PaletteId } from "@/lib/palette";
import {
  activatePreferenceOwner,
  adoptLegacyPalette,
  editPreferences,
  readPreferences,
  type LocalPreferences,
} from "@/lib/preferences";
import {
  currentSyncHold,
  holdSync,
  releaseSyncHold,
  syncAcceptsNewWork,
} from "@/lib/sync/epoch";
import { enqueueAccountWork } from "@/lib/sync/queue";
import { runAccountSyncUntilQuiet, type SyncResult } from "@/lib/sync/runSync";
import { paginateText } from "@/lib/text/paginate";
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
import type { ChromeApi } from "./useChrome";
import type { LoadNote } from "./LoadingScreen";
import { useDraft } from "./useDraft";
import type { StorageNoteApi } from "./useStorageNote";

export type RemoteLibrarySink = {
  onTextMissing: () => void;
  onHistory: (rows: Awaited<ReturnType<typeof listLookupsForLanguage>>) => void;
};

type UseLibraryOptions = {
  note: StorageNoteApi;
  chrome: ChromeApi;
  remoteLibrary: RefObject<RemoteLibrarySink | null>;
};

export function useLibrary({ note, chrome, remoteLibrary }: UseLibraryOptions) {
  const { data: session, isPending: sessionPending } = useSession();
  const previousUserIdRef = useRef<string | null | undefined>(undefined);
  const activeIdRef = useRef<string | null>(null);
  const showFormRef = useRef(true);
  const signInPrefSnapshotRef = useRef<LocalPreferences | null>(null);
  const lastFocusSyncAtRef = useRef(0);

  const initialPrefs = useMemo(() => readPreferences(), []);

  const [ready, setReady] = useState(false);
  const [loadNote, setLoadNote] = useState<LoadNote | null>(null);
  const [texts, setTexts] = useState<TextRow[]>([]);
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

  useLayoutEffect(() => {
    const next = adoptLegacyPalette();
    setPalette(next);
    applyPalette(next);
  }, []);

  useLayoutEffect(() => {
    activeIdRef.current = activeId;
    showFormRef.current = showForm;
  }, [activeId, showForm]);

  const draft = useDraft({
    initialPrefs,
    onLanguageCommitted() {
      if (session?.user && syncAcceptsNewWork()) void performSync(true);
    },
  });

  const activeText = texts.find((text) => text.id === activeId) ?? null;

  const pages = useMemo(() => {
    if (!activeText) return [];
    return paginateText(activeText.content, activeText.language);
  }, [activeText]);

  const [pagedTextId, setPagedTextId] = useState(activeId);

  const currentPage = pages[pageIndex] ?? null;
  const isSignedIn = Boolean(session?.user);

  function applyPreferencesToUi(prefs: LocalPreferences, forceDraft = false) {
    setHighlighting(prefs.highlighting);
    setPalette(prefs.palette);
    applyPalette(prefs.palette);
    draft.applyLanguage(prefs, forceDraft || !showFormRef.current);
  }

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
  async function syncNow(quiet: boolean, scope: DbScope): Promise<SyncResult | null> {
    if (!scope.userId || getActiveUserId() !== scope.userId) return null;
    const result = await runAccountSyncUntilQuiet(
      scope.db,
      scope.epoch,
      () => {
        setLoadNote("loading");
      },
      { retryTransient: true },
    );
    if (result.aborted || getActiveUserId() !== scope.userId) return result;
    if (result.forkedIds && result.forkedIds.size > 0) {
      const remapped = activeIdRef.current
        ? result.forkedIds.get(activeIdRef.current)
        : undefined;
      if (remapped) {
        activeIdRef.current = remapped;
        setActiveId(remapped);
      }
    }
    announceLibraryChange(scope.userId);
    applyPreferencesToUi(readPreferences());
    await reloadTextsFromDb(scope.db, scope.userId);
    if (getActiveUserId() === scope.userId) {
      const rows = await listTexts(scope.db);
      const open = rows.find((row) => row.id === activeIdRef.current);
      const sink = remoteLibrary.current;
      if (!open) {
        sink?.onTextMissing();
      } else {
        const historyRows = await listLookupsForLanguage(scope.db, open.language);
        if (getActiveUserId() === scope.userId) {
          sink?.onHistory(historyRows);
        }
      }
    }
    if (result.limitError && result.error) {
      note.showParkedNote(result.error);
      return result;
    }
    if (result.parkedNote) {
      note.showParkedNote(result.parkedNote);
      return result;
    }
    if (result.ok && result.pullFailed) {
      note.setStorageNote(
        result.error ??
          "Could not download account data. Local changes were still uploaded.",
      );
      return result;
    }
    if (!result.ok) {
      note.setStorageNote(result.error ?? "Sync failed.");
      return result;
    }
    if (
      !quiet &&
      (result.pulled.texts > 0 ||
        result.pulled.lookups > 0 ||
        result.pulled.contexts > 0)
    ) {
      note.setStorageNote(
        `Synced from account: ${result.pulled.texts} texts, ${result.pulled.lookups} lookups, ${result.pulled.contexts} contexts.`,
      );
    }
    return result;
  }

  async function releaseParkedNote(db: DbScope["db"]) {
    if (!note.noteRetryRef.current) return;
    if (await hasParkedRows(db)) return;
    note.setStorageNote(null);
  }

  async function retryParked() {
    const scope = captureScope();
    note.setStorageNote(null);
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
    return enqueueAccountWork(async () => {
      await syncNow(quiet, scope);
    });
  }

  function choosePalette(id: PaletteId) {
    setPalette(id);
    applyPalette(id);
    editPreferences({ palette: id });
    if (session?.user && syncAcceptsNewWork()) void performSync(true);
  }

  function toggleHighlighting() {
    const next = !highlighting;
    setHighlighting(next);
    editPreferences({ highlighting: next });
    if (session?.user && syncAcceptsNewWork()) void performSync(true);
  }

  function startNewText() {
    setEditingId(null);
    draft.resetDraft();
    chrome.closeReaderNotices();
    chrome.setShowWordSearch(false);
    setShowForm(true);
  }

  function startEditText() {
    if (!activeText) return;
    draft.beginEdit(activeText);
    setEditingId(activeText.id);
    chrome.closeReaderNotices();
    chrome.setShowWordSearch(false);
    setShowForm(true);
  }

  function cancelDraft() {
    setEditingId(null);
    setShowForm(false);
    draft.setLanguageQuery("");
    draft.setFormError(null);
  }

  function finishSavedText(stored: TextRow, scopeUserId: string | null) {
    editPreferences({
      language: stored.language,
      languageLabel: stored.languageLabel,
    });
    setTexts((current) => {
      const without = current.filter((row) => row.id !== stored.id);
      return [...without, stored].sort((a, b) => a.created_at - b.created_at);
    });
    setActiveId(stored.id);
    setPageIndex(0);
    setEditingId(null);
    chrome.closeReaderNotices();
    setShowForm(false);
    draft.resetDraft();
    if (
      scopeUserId &&
      getActiveUserId() === scopeUserId &&
      syncAcceptsNewWork()
    ) {
      return performSync(true);
    }
    return Promise.resolve();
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
    if (editingId && !original) {
      draft.setFormError("That text is no longer on this device.");
      return;
    }

    const scope = captureScope();

    if (original) {
      const kind = textEditKind(original, {
        title,
        language: draft.draftLanguage,
        languageLabel: draft.draftLanguageLabel,
        content,
      });
      if (kind === "noop") {
        setEditingId(null);
        setShowForm(false);
        draft.resetDraft();
        return;
      }

      const next: TextRow = {
        ...original,
        title,
        language: draft.draftLanguage,
        languageLabel: draft.draftLanguageLabel,
        content,
        updated_at: Date.now(),
        synced_at: "",
      };
      delete next.sync_error;
      try {
        const result = await saveText(scope.db, next);
        if (!result.ok) {
          draft.setFormError(result.error.message);
          return;
        }
        announceLibraryChange(scope.userId);
        await finishSavedText(result.text, scope.userId);
      } catch {
        draft.setFormError("Could not save the text in this browser.");
      }
      return;
    }

    const now = Date.now();
    const saved: TextRow = {
      id: crypto.randomUUID(),
      title,
      language: draft.draftLanguage,
      languageLabel: draft.draftLanguageLabel,
      content,
      created_at: now,
      updated_at: now,
      synced_at: "",
      base_rev: 0,
    };

    try {
      const result = await saveText(scope.db, saved);
      if (!result.ok) {
        draft.setFormError(result.error.message);
        return;
      }
      announceLibraryChange(scope.userId);
      await finishSavedText(result.text, scope.userId);
    } catch {
      draft.setFormError("Could not save the text in this browser.");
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
      // Refresh from the database anyway. A row that is already gone
      // stays gone; a row the delete did not remove stays on screen.
    }
    if (getActiveUserId() !== scope.userId) return;
    let rows: TextRow[];
    try {
      rows = await listTexts(scope.db);
    } catch {
      return;
    }
    if (getActiveUserId() !== scope.userId) return;
    const follow = followTextRemoval(rows, id, activeIdRef.current);
    setTexts(rows);
    if (follow.kind === "cleared") {
      setActiveId(null);
      startNewText();
    } else if (follow.kind === "opened") {
      setActiveId(follow.id);
      setShowForm(false);
    }
  }

  useEffect(() => {
    setLoadNote((current) => current ?? "checking");
  }, []);

  useEffect(() => {
    if (sessionPending) return;

    let cancelled = false;
    const userId = session?.user?.id ?? null;
    const previousUserId = previousUserIdRef.current;
    const justSignedIn = Boolean(userId && userId !== previousUserId);

    const userChanged = userId !== previousUserId;
    if (userChanged) {
      clearDefineCache();
      const before = readPreferences();
      // Snapshot the guest record before the account record replaces it.
      if (userId && (before.ownerId ?? null) !== userId) {
        signInPrefSnapshotRef.current = before;
      }
      applyPreferencesToUi(activatePreferenceOwner(userId), true);
    }

    async function load() {
      try {
        // Hold before the first await so "online" cannot sync before the choice.
        if (justSignedIn && userId) holdSync("sign-in-choice");
        setDbUser(userId);
        const db = captureScope().db;

        const rows = await listTexts(db);
        if (cancelled || getActiveUserId() !== userId) return;
        if (rows.length > 0) setLoadNote("loading");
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
        setPalette(prefs.palette);
        applyPalette(prefs.palette);

        if (justSignedIn && userId) {
          const guestData = await guestHasData();
          if (cancelled || getActiveUserId() !== userId) return;
          if (guestData) {
            // One-time choice: bring guest rows into the account, or discard.
            // Keep the guest snapshot taken before the account record was loaded.
            if (!signInPrefSnapshotRef.current) {
              signInPrefSnapshotRef.current = readPreferences();
            }
            setSignInGuestCounts(await countGuestData());
            setShowSignInSyncPrompt(true);
          } else {
            if (currentSyncHold() === "sign-in-choice") releaseSyncHold();
            await performSync(true);
          }
        } else if (userId) {
          void performSync(true);
        }
      } catch {
        if (!cancelled) {
          note.setStorageNote(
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
    // Re-run on auth identity only. performSync reads the latest scope when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionPending, session?.user?.id]);

  useEffect(() => {
    const FOCUS_SYNC_INTERVAL_MS = 10_000;
    function maybeSync() {
      if (!session?.user || !syncAcceptsNewWork()) return;
      const now = Date.now();
      if (now - lastFocusSyncAtRef.current < FOCUS_SYNC_INTERVAL_MS) return;
      lastFocusSyncAtRef.current = now;
      void performSync(true);
    }
    function onOnline() {
      if (session?.user && syncAcceptsNewWork()) {
        lastFocusSyncAtRef.current = Date.now();
        void performSync(true);
      }
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") maybeSync();
    }
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", maybeSync);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", maybeSync);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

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
        const sink = remoteLibrary.current;
        if (!open) {
          sink?.onTextMissing();
          return;
        }
        const historyRows = await listLookupsForLanguage(db, open.language);
        if (getActiveUserId() !== userId) return;
        sink?.onHistory(historyRows);
      })();
    };
    return () => channel.close();
    // The sink is read from the ref when a message arrives. reloadTextsFromDb only writes state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (activeId !== pagedTextId) {
    setPagedTextId(activeId);
    setPageIndex(0);
  } else if (pages.length > 0 && pageIndex >= pages.length) {
    setPageIndex(pages.length - 1);
  }

  return {
    ready,
    loadNote,
    sessionPending,
    isSignedIn,
    texts,
    setTexts,
    activeId,
    setActiveId,
    showForm,
    setShowForm,
    activeText,
    pages,
    pageIndex,
    setPageIndex,
    currentPage,
    highlighting,
    toggleHighlighting,
    palette,
    choosePalette,
    storageNote: note.storageNote,
    noteRetry: note.noteRetry,
    setStorageNote: note.setStorageNote,
    retryParked,
    showSignInSyncPrompt,
    setShowSignInSyncPrompt,
    signInGuestCounts,
    setSignInGuestCounts,
    signInPrefSnapshotRef,
    activeIdRef,
    showRemoveTextPrompt,
    setShowRemoveTextPrompt,
    startNewText,
    startEditText,
    editingId,
    cancelDraft,
    confirmRemoveActiveText,
    handleSubmit,
    reloadTextsFromDb,
    syncNow,
    applyPreferencesToUi,
    performSync,
    releaseParkedNote,
    draft,
  };
}

export type LibraryModel = ReturnType<typeof useLibrary>;
