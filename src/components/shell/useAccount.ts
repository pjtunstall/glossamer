"use client";

import type { GuestDataCounts } from "@/components/SyncDialogs";
import { deleteUser, signOut, useSession } from "@/lib/auth-client";
import { parseExportPayload } from "@/lib/db/exportImport";
import { cleanupLegacyUserDb } from "@/lib/db/guestDb";
import { announceLibraryChange } from "@/lib/db/tabSignal";
import {
  clearPendingRecentAction,
  readPendingRecentAction,
  writePendingRecentAction,
  type PendingRecentAction,
} from "@/lib/pendingRecentAction";
import {
  resolveReauthProviders,
  startSocialSignIn,
  type OAuthFlags,
  type OAuthProviderId,
} from "@/lib/reauthProviders";
import {
  beginPendingImportRead,
  clearPendingImport,
  pendingImportReadStarted,
  writePendingImport,
} from "@/lib/pendingImportPayload";
import { sessionIsRecent } from "@/lib/sessionRecent";
import {
  bringGuestIntoAccount,
  deleteAllAccountData,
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
    useState<PendingRecentAction>("close-account");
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

  function failRecentAction(action: PendingRecentAction) {
    const message =
      action === "close-account"
        ? "Could not close the account. Try again."
        : action === "clear-account"
          ? "Could not clear account data. Try again."
          : action === "export"
            ? "Could not export data. Try again."
            : "Could not import that file. Try again.";
    deps.setStorageNote(message);
  }

  async function dropRecentAction(action: PendingRecentAction) {
    clearPendingRecentAction();
    await clearPendingImport();
    failRecentAction(action);
    setAccountBusy(false);
  }

  async function startReauthForAction(action: PendingRecentAction) {
    if (action !== "import") await clearPendingImport();
    writePendingRecentAction(action);
    setReauthPurpose(action);
    setAccountBusy(true);
    try {
      const providers = await resolveReauthProviders(deps.oauth);
      if (providers.length === 0) {
        await dropRecentAction(action);
        return;
      }
      if (providers.length === 1) {
        const started = await startSocialSignIn(providers[0]!);
        if (!started) await dropRecentAction(action);
        return;
      }
      setReauthProviders(providers);
      setShowReauthPrompt(true);
      setAccountBusy(false);
    } catch {
      await dropRecentAction(action);
    }
  }

  async function confirmReauthProvider(provider: OAuthProviderId) {
    setShowReauthPrompt(false);
    setAccountBusy(true);
    const started = await startSocialSignIn(provider);
    if (!started) await dropRecentAction(reauthPurpose);
  }

  function cancelReauth() {
    clearPendingRecentAction();
    void clearPendingImport();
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
        const brought = await bringGuestIntoAccount(snapshot);
        if (deps.storeRef.current !== targetStore) return;
        if (!brought.ok) {
          deps.setStorageNote(brought.error.message);
          return;
        }
        await clearGuestData();
        announceLibraryChange(targetStore.userId);
        await deps.reloadTextsFromStore(targetStore);
        deps.setStorageNote(
          `Moved ${brought.value.counts.texts} texts, ${brought.value.counts.lookups} lookups, and ${brought.value.counts.contexts} context sentences into this account.`,
        );
      } catch {
        deps.setStorageNote("Could not move data from before sign-in.");
      }
    });
  }

  function handleSignInLeaveGuest() {
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);
    deps.setStorageNote(
      "Left the data from before sign-in in this browser. Sign out to return to it.",
    );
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
    if (!sessionCreatedAt || !sessionIsRecent(sessionCreatedAt)) {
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
        // Legacy support: delete a leftover per-user IndexedDB from an earlier version.
        // A reader of the current app can skip this.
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
    if (!sessionCreatedAt || !sessionIsRecent(sessionCreatedAt)) {
      await startReauthForAction("close-account");
      return;
    }
    await performCloseAccount();
  }

  useEffect(() => {
    if (resumeHandledRef.current) return;
    if (!deps.libraryReady || sessionPending) return;
    if (!deps.isSignedIn) {
      if (
        readPendingRecentAction() !== "import" &&
        !pendingImportReadStarted()
      ) {
        void clearPendingImport();
      }
      return;
    }
    const pending = readPendingRecentAction();
    if (!pending) {
      if (!pendingImportReadStarted()) void clearPendingImport();
      return;
    }
    const importFile = pending === "import" ? beginPendingImportRead() : null;
    resumeHandledRef.current = true;
    if (!sessionCreatedAt || !sessionIsRecent(sessionCreatedAt)) {
      clearPendingRecentAction();
      void clearPendingImport();
      failRecentAction(pending);
      return;
    }
    clearPendingRecentAction();
    // A full reload after OAuth looks like a new sign-in; do not leave the
    // bring prompt on top of the action the user already confirmed.
    queueMicrotask(() => {
      deps.setShowSignInSyncPrompt(false);
      deps.setSignInGuestCounts(null);
      if (pending === "close-account") {
        void performCloseAccount();
      } else if (pending === "clear-account") {
        void performClearAccountData();
      } else if (pending === "export") {
        void performExport();
      } else if (importFile) {
        void resumeImport(importFile);
      }
    });
    // Resume once after OAuth return when the library and session are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps.libraryReady, deps.isSignedIn, sessionPending, sessionCreatedAt]);

  async function performExport() {
    const targetStore = deps.storeRef.current;
    await whileAccountBusy(async () => {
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
        anchor.download = `glossamer-export-${Temporal.Now.plainDateISO("UTC").toString()}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
        deps.setStorageNote(null);
      } catch {
        deps.setStorageNote("Could not export data.");
      }
    });
  }

  async function handleExport() {
    if (
      deps.isSignedIn &&
      (!sessionCreatedAt || !sessionIsRecent(sessionCreatedAt))
    ) {
      await startReauthForAction("export");
      return;
    }
    await performExport();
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

  async function runImport(parsed: unknown) {
    await whileAccountBusy(async () => {
      try {
        await applyImport(parsed, true);
      } catch {
        deps.setStorageNote("Could not import that file.");
      }
    });
  }

  async function resumeImport(file: Promise<unknown | null>) {
    const parsed = await file;
    await clearPendingImport();
    if (parsed == null) {
      deps.setStorageNote("Could not import that file. Try again.");
      return;
    }
    await runImport(parsed);
  }

  async function confirmImportReplace() {
    const parsed = importPendingRef.current;
    importPendingRef.current = null;
    setShowImportPrompt(false);
    if (!parsed) return;
    if (!sessionCreatedAt || !sessionIsRecent(sessionCreatedAt)) {
      setAccountBusy(true);
      const stored = await writePendingImport(parsed);
      if (!stored) {
        setAccountBusy(false);
        deps.setStorageNote(
          "Could not keep that file while confirming your sign-in. Choose it again.",
        );
        return;
      }
      await startReauthForAction("import");
      return;
    }
    await runImport(parsed);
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
    handleSignInLeaveGuest,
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
