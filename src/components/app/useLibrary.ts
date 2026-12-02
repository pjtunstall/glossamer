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
import { isNewAccountSession } from "@/lib/sessionFresh";
import { applyPalette, type PaletteId } from "@/lib/palette";
import { createAccountStore } from "@/lib/store/accountStore";
import {
  adoptLegacyGuestPalette,
  cacheBootPreferences,
  defaultUserPreferences,
  readGuestPreferences,
} from "@/lib/store/guestPreferences";
import { countGuestData, createGuestStore } from "@/lib/store/guestStore";
import type { LibraryStore } from "@/lib/store/LibraryStore";
import type { LookupItem, TextItem, UserPreferences } from "@/lib/store/types";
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
import type { LoadNote } from "./LoadingScreen";
import type { ChromeApi } from "./useChrome";
import { useDraft } from "./useDraft";
import type { StorageNoteApi } from "./useStorageNote";

export type RemoteLibrarySink = {
  onTextMissing: () => void;
  onHistory: (rows: LookupItem[]) => void;
};

type UseLibraryOptions = {
  note: StorageNoteApi;
  chrome: ChromeApi;
  remoteLibrary: RefObject<RemoteLibrarySink | null>;
};

const FOCUS_REFRESH_INTERVAL_MS = 30_000;

export function useLibrary({ note, chrome, remoteLibrary }: UseLibraryOptions) {
  const { data: session, isPending: sessionPending } = useSession();
  const userId = session?.user?.id ?? null;
  const store = useMemo<LibraryStore>(
    () => (userId ? createAccountStore(userId) : createGuestStore()),
    [userId],
  );

  const storeRef = useRef<LibraryStore>(store);
  const previousUserIdRef = useRef<string | null | undefined>(undefined);
  const activeIdRef = useRef<string | null>(null);
  const showFormRef = useRef(true);
  const lastFocusRefreshAtRef = useRef(0);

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

  useLayoutEffect(() => {
    applyPalette(initialPrefs.palette);
  }, [initialPrefs.palette]);

  useLayoutEffect(() => {
    storeRef.current = store;
    activeIdRef.current = activeId;
    showFormRef.current = showForm;
  }, [store, activeId, showForm]);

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

  const [pagedTextId, setPagedTextId] = useState(activeId);

  const currentPage = pages[pageIndex] ?? null;
  const isSignedIn = Boolean(userId);

  function applyPreferencesToUi(prefs: UserPreferences, forceDraft = false) {
    setHighlighting(prefs.highlighting);
    setPalette(prefs.palette);
    applyPalette(prefs.palette);
    draft.applyLanguage(prefs, forceDraft || !showFormRef.current);
  }

  async function reloadTextsFromStore(targetStore: LibraryStore = storeRef.current) {
    const res = await targetStore.listTexts();
    if (!res.ok || storeRef.current !== targetStore) return null;
    const rows = res.value;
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

  function finishSavedText(stored: TextItem, targetStore: LibraryStore) {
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
        });
        if (storeRef.current !== targetStore) return;
        if (!result.ok) {
          if (result.error.code === "not_found") {
            await saveAsNewText();
            return;
          }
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

    try {
      const del = await targetStore.deleteText(id);
      if (storeRef.current !== targetStore) return;
      if (!del.ok) {
        note.setStorageNote(del.error.message);
        return;
      }
      announceLibraryChange(targetStore.userId);
    } catch {
      if (storeRef.current !== targetStore) return;
      note.setStorageNote("Could not remove that text.");
      return;
    }

    setTexts((current) => {
      const remaining = current.filter((row) => row.id !== id);
      const follow = followTextRemoval(remaining, id, activeIdRef.current);
      if (follow.kind === "cleared") {
        setActiveId(null);
        startNewText();
      } else if (follow.kind === "opened") {
        setActiveId(follow.id);
        setShowForm(false);
      }
      return remaining;
    });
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
    const offerGuestMerge =
      justSignedIn &&
      isNewAccountSession(session?.user?.createdAt, session?.session?.createdAt);

    if (userChanged) {
      clearDefineCache();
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

        const boot = await targetStore.bootstrap();
        if (cancelled || storeRef.current !== targetStore) return;

        previousUserIdRef.current = userId;

        if (!boot.ok) {
          note.setStorageNote(boot.error.message);
          return;
        }

        const rows = boot.value.texts;
        const prefs = boot.value.preferences ?? defaultUserPreferences();

        if (!userId) {
          // Ensure boot palette key matches guest preferences after sign-out.
          cacheBootPreferences(prefs);
        }
        applyPreferencesToUi(prefs, userChanged && !keepDraft);

        setTexts(rows);
        if (keepDraft) {
          setShowForm(true);
          setActiveId(rows.length > 0 ? rows[rows.length - 1]!.id : null);
        } else if (userChanged) {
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

        if (offerGuestMerge) {
          try {
            const counts = await countGuestData();
            if (cancelled || storeRef.current !== targetStore) return;
            if (counts.texts + counts.lookups + counts.contexts > 0) {
              setSignInGuestCounts(counts);
              setShowSignInSyncPrompt(true);
            }
          } catch {
            // IndexedDB unavailable — skip guest merge prompt.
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

  useEffect(() => {
    if (!userId) return;
    const targetStore = store;

    function maybeRefresh() {
      if (storeRef.current !== targetStore) return;
      if (showFormRef.current) return;
      const now = Date.now();
      if (now - lastFocusRefreshAtRef.current < FOCUS_REFRESH_INTERVAL_MS) {
        return;
      }
      lastFocusRefreshAtRef.current = now;
      void reloadTextsFromStore(targetStore);
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") maybeRefresh();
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
        const rows = await reloadTextsFromStore(targetStore);
        if (!rows || storeRef.current !== targetStore) return;
        const open = rows.find((row) => row.id === activeIdRef.current);
        const sink = remoteLibrary.current;
        if (!open) {
          sink?.onTextMissing();
          return;
        }
        const historyRes = await targetStore.listLookups(open.language);
        if (storeRef.current !== targetStore || !historyRes.ok) return;
        sink?.onHistory(historyRes.value);
      })();
    };
    return () => channel.close();
  }, [remoteLibrary]);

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
    setPageIndex,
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
