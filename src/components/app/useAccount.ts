"use client";

import type { GuestDataCounts } from "@/components/SyncDialogs";
import { deleteUser, signOut, useSession } from "@/lib/auth-client";
import { parseExportPayload } from "@/lib/db/exportImport";
import { cleanupLegacyUserDb } from "@/lib/db/guestDb";
import { announceLibraryChange } from "@/lib/db/tabSignal";
import {
  clearPendingFreshAction,
  readPendingFreshAction,
  writePendingFreshAction,
  type PendingFreshAction,
} from "@/lib/pendingFreshAction";
import {
  resolveReauthProviders,
  startSocialSignIn,
  type OAuthFlags,
  type OAuthProviderId,
} from "@/lib/reauthProviders";
import { sessionIsFresh } from "@/lib/sessionFresh";
import {
  deleteAllAccountData,
  mergeGuestIntoAccount,
} from "@/lib/store/accountStore";
import {
  cacheBootPreferences,
  defaultUserPreferences,
  resetGuestPreferences,
} from "@/lib/store/guestPreferences";
import {
  clearGuestData,
  hasGuestData,
  readGuestSnapshot,
} from "@/lib/store/guestStore";
import type { LibraryStore } from "@/lib/store/LibraryStore";
import type { TextItem, UserPreferences } from "@/lib/store/types";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { importNote } from "./importNote";

export type AccountDeps = {
  storeRef: RefObject<LibraryStore>;
  setStorageNote: (message: string | null) => void;
  reloadTextsFromStore: (
    targetStore?: LibraryStore,
  ) => Promise<TextItem[] | null>;
  applyPreferencesToUi: (prefs: UserPreferences, forceDraft?: boolean) => void;
  setTexts: Dispatch<SetStateAction<TextItem[]>>;
  setActiveId: Dispatch<SetStateAction<string | null>>;
  setShowForm: Dispatch<SetStateAction<boolean>>;
  setShowSignInSyncPrompt: Dispatch<SetStateAction<boolean>>;
  setSignInGuestCounts: Dispatch<SetStateAction<GuestDataCounts | null>>;
  clearLookup: () => void;
  isSignedIn: boolean;
  libraryReady: boolean;
  oauth: OAuthFlags;
};

export function useAccount(deps: AccountDeps) {
  const { data: session, isPending: sessionPending } = useSession();
  const sessionCreatedAt = session?.session.createdAt;
  const [showImportPrompt, setShowImportPrompt] = useState(false);
  const [showClearBrowserPrompt, setShowClearBrowserPrompt] = useState(false);
  const [showClearAccountPrompt, setShowClearAccountPrompt] = useState(false);
  const [showCloseAccountPrompt, setShowCloseAccountPrompt] = useState(false);
  const [showReauthPrompt, setShowReauthPrompt] = useState(false);
  const [reauthPurpose, setReauthPurpose] =
    useState<PendingFreshAction>("close-account");
  const [reauthProviders, setReauthProviders] = useState<OAuthProviderId[]>([]);
  const [accountBusy, setAccountBusy] = useState(false);
  const importPendingRef = useRef<unknown>(null);
  const resumeHandledRef = useRef(false);

  async function whileAccountBusy(work: () => Promise<void>) {
    setAccountBusy(true);
    try {
      await work();
    } finally {
      setAccountBusy(false);
    }
  }

  function failFreshAction(action: PendingFreshAction) {
    deps.setStorageNote(
      action === "close-account"
        ? "Could not close the account. Try again."
        : "Could not clear account data. Try again.",
    );
  }

  async function startReauthForAction(action: PendingFreshAction) {
    writePendingFreshAction(action);
    setReauthPurpose(action);
    setAccountBusy(true);
    try {
      const providers = await resolveReauthProviders(deps.oauth);
      if (providers.length === 0) {
        clearPendingFreshAction();
        failFreshAction(action);
        setAccountBusy(false);
        return;
      }
      if (providers.length === 1) {
        const started = await startSocialSignIn(providers[0]!);
        if (!started) {
          clearPendingFreshAction();
          failFreshAction(action);
          setAccountBusy(false);
        }
        return;
      }
      setReauthProviders(providers);
      setShowReauthPrompt(true);
      setAccountBusy(false);
    } catch {
      clearPendingFreshAction();
      failFreshAction(action);
      setAccountBusy(false);
    }
  }

  async function confirmReauthProvider(provider: OAuthProviderId) {
    setShowReauthPrompt(false);
    setAccountBusy(true);
    const started = await startSocialSignIn(provider);
    if (!started) {
      clearPendingFreshAction();
      failFreshAction(reauthPurpose);
      setAccountBusy(false);
    }
  }

  function cancelReauth() {
    clearPendingFreshAction();
    setShowReauthPrompt(false);
    setAccountBusy(false);
  }

  async function handleSignInBringGuest() {
    const targetStore = deps.storeRef.current;
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);

    await whileAccountBusy(async () => {
      try {
        if (!(await hasGuestData())) return;
        const snapshot = await readGuestSnapshot();
        const merged = await mergeGuestIntoAccount(snapshot);
        if (deps.storeRef.current !== targetStore) return;
        if (!merged.ok) {
          deps.setStorageNote(merged.error.message);
          return;
        }
        await clearGuestData();
        announceLibraryChange(targetStore.userId);
        await deps.reloadTextsFromStore(targetStore);
        const totalReassigned =
          merged.value.reassigned.texts + merged.value.reassigned.lookups;
        const reassignedNote = totalReassigned
          ? ` ${totalReassigned} kept under a new id because that id was already in the account with different data.`
          : "";
        deps.setStorageNote(
          `Moved ${merged.value.counts.texts} texts, ${merged.value.counts.lookups} lookups, and ${merged.value.counts.contexts} context sentences into this account.${reassignedNote}`,
        );
      } catch {
        deps.setStorageNote("Could not move data from before sign-in.");
      }
    });
  }

  async function handleSignInDiscardGuest() {
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);

    await whileAccountBusy(async () => {
      try {
        await clearGuestData();
        deps.setStorageNote("Discarded browser data from before sign-in.");
      } catch {
        deps.setStorageNote("Could not discard browser data.");
      }
    });
  }

  async function handleSignInCancelGuest() {
    // Abort sign-in: leave guest data and guest preferences untouched.
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);
    await whileAccountBusy(async () => {
      try {
        await signOut();
      } catch {
        deps.setStorageNote("Could not cancel sign-in.");
      }
    });
  }

  async function requestSignOut() {
    await whileAccountBusy(async () => {
      try {
        await signOut();
      } catch {
        deps.setStorageNote("Could not sign out.");
      }
    });
  }

  async function confirmClearBrowser() {
    setShowClearBrowserPrompt(false);
    try {
      await clearGuestData();
      announceLibraryChange(null);
      deps.applyPreferencesToUi(resetGuestPreferences(), true);
      deps.setTexts([]);
      deps.setActiveId(null);
      deps.setShowForm(true);
      deps.clearLookup();
      deps.setStorageNote("Cleared all data stored in this browser.");
    } catch {
      deps.setStorageNote("Could not clear browser data.");
    }
  }

  async function performClearAccountData() {
    const targetStore = deps.storeRef.current;
    await whileAccountBusy(async () => {
      try {
        const result = await deleteAllAccountData();
        if (deps.storeRef.current !== targetStore) return;
        if (!result.ok) {
          deps.setStorageNote(
            result.error.code === "forbidden"
              ? "Could not clear account data. Try again."
              : result.error.message,
          );
          return;
        }
        const defaults = defaultUserPreferences();
        cacheBootPreferences(defaults);
        announceLibraryChange(targetStore.userId);
        deps.applyPreferencesToUi(defaults, true);
        deps.setTexts([]);
        deps.setActiveId(null);
        deps.setShowForm(true);
        deps.clearLookup();
        deps.setStorageNote("Cleared all data from your account.");
      } catch {
        deps.setStorageNote("Could not clear account data.");
      }
    });
  }

  async function confirmClearAccountData() {
    setShowClearAccountPrompt(false);
    if (!sessionCreatedAt || !sessionIsFresh(sessionCreatedAt)) {
      await startReauthForAction("clear-account");
      return;
    }
    await performClearAccountData();
  }

  async function performCloseAccount() {
    const userId = deps.storeRef.current.userId;
    await whileAccountBusy(async () => {
      try {
        const result = await deleteUser();
        if (result.error) {
          deps.setStorageNote("Could not close the account. Try again.");
          return;
        }
        if (userId) void cleanupLegacyUserDb(userId);
        const defaults = defaultUserPreferences();
        cacheBootPreferences(defaults);
        announceLibraryChange(userId);
        deps.applyPreferencesToUi(defaults, true);
        deps.setTexts([]);
        deps.setActiveId(null);
        deps.setShowForm(true);
        deps.clearLookup();
        deps.setStorageNote("Account closed and personal data removed.");
      } catch {
        deps.setStorageNote("Could not close the account. Try again.");
      }
    });
  }

  async function confirmCloseAccount() {
    setShowCloseAccountPrompt(false);
    if (!sessionCreatedAt || !sessionIsFresh(sessionCreatedAt)) {
      await startReauthForAction("close-account");
      return;
    }
    await performCloseAccount();
  }

  useEffect(() => {
    if (
      resumeHandledRef.current ||
      !deps.libraryReady ||
      sessionPending ||
      !deps.isSignedIn
    ) {
      return;
    }
    const pending = readPendingFreshAction();
    if (!pending) return;
    resumeHandledRef.current = true;
    if (!sessionCreatedAt || !sessionIsFresh(sessionCreatedAt)) {
      clearPendingFreshAction();
      failFreshAction(pending);
      return;
    }
    clearPendingFreshAction();
    // A full reload after OAuth looks like a new sign-in; do not leave the
    // guest-merge prompt on top of the action the user already confirmed.
    queueMicrotask(() => {
      deps.setShowSignInSyncPrompt(false);
      deps.setSignInGuestCounts(null);
      if (pending === "close-account") {
        void performCloseAccount();
      } else {
        void performClearAccountData();
      }
    });
    // Resume once after OAuth return when the library and session are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps.libraryReady, deps.isSignedIn, sessionPending, sessionCreatedAt]);

  async function handleExport() {
    const targetStore = deps.storeRef.current;
    try {
      const res = await targetStore.exportData();
      if (deps.storeRef.current !== targetStore) return;
      if (!res.ok) {
        deps.setStorageNote(res.error.message);
        return;
      }
      const blob = new Blob([JSON.stringify(res.value, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `glossamer-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      deps.setStorageNote(null);
    } catch {
      deps.setStorageNote("Could not export data.");
    }
  }

  async function applyImport(raw: unknown, signedIn: boolean): Promise<void> {
    const targetStore = deps.storeRef.current;

    // Validate locally first so oversized/invalid files fail immediately.
    const parsed = parseExportPayload(raw);
    if (!parsed.ok) {
      deps.setStorageNote(parsed.error);
      return;
    }

    const res = await targetStore.importData(raw);
    if (deps.storeRef.current !== targetStore) return;
    if (!res.ok) {
      deps.setStorageNote(res.error.message);
      return;
    }

    announceLibraryChange(targetStore.userId);
    const rows = (await deps.reloadTextsFromStore(targetStore)) ?? [];
    if (deps.storeRef.current !== targetStore) return;

    if (res.value.preferences) {
      deps.applyPreferencesToUi(res.value.preferences, true);
    }
    if (rows.length > 0) {
      deps.setActiveId(rows[rows.length - 1]!.id);
      deps.setShowForm(false);
    } else {
      deps.setActiveId(null);
      deps.setShowForm(true);
    }
    deps.clearLookup();

    const summary = importNote({
      texts: res.value.counts.texts,
      lookups: res.value.counts.lookups,
      contexts: res.value.counts.contexts,
      skipped: res.value.skipped,
    });
    deps.setStorageNote(
      signedIn ? `${summary} Replaced the account with this file.` : summary,
    );
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (deps.isSignedIn) {
        importPendingRef.current = parsed;
        setShowImportPrompt(true);
        return;
      }
      await applyImport(parsed, false);
    } catch {
      deps.setStorageNote("Could not read that import file.");
    }
  }

  async function confirmImportReplace() {
    const parsed = importPendingRef.current;
    importPendingRef.current = null;
    setShowImportPrompt(false);
    if (!parsed) return;
    await whileAccountBusy(async () => {
      try {
        await applyImport(parsed, true);
      } catch {
        deps.setStorageNote("Could not import that file.");
      }
    });
  }

  function cancelImport() {
    importPendingRef.current = null;
    setShowImportPrompt(false);
  }

  return {
    showImportPrompt,
    showClearBrowserPrompt,
    setShowClearBrowserPrompt,
    showClearAccountPrompt,
    setShowClearAccountPrompt,
    showCloseAccountPrompt,
    setShowCloseAccountPrompt,
    showReauthPrompt,
    reauthPurpose,
    reauthProviders,
    confirmReauthProvider,
    cancelReauth,
    handleSignInBringGuest,
    handleSignInDiscardGuest,
    handleSignInCancelGuest,
    accountBusy,
    requestSignOut,
    confirmClearBrowser,
    confirmClearAccountData,
    confirmCloseAccount,
    handleExport,
    handleImportFile,
    confirmImportReplace,
    cancelImport,
  };
}

export type AccountModel = ReturnType<typeof useAccount>;
