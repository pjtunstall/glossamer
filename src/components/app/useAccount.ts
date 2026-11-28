"use client";

import { deleteUser, signOut } from "@/lib/auth-client";
import { SYNC_FETCH_TIMEOUT_MS } from "@/lib/config";
import { clearActiveDatabase, clearGuestDatabase } from "@/lib/db/clearAll";
import {
  exportGuestData,
  importGuestData,
  writeImportTombstones,
} from "@/lib/db/exportImport";
import {
  guestHasData,
  mergeGuestIntoActiveDb,
  type GuestDataCounts,
} from "@/lib/db/mergeGuest";
import { captureScope, scopeWritable, type DbScope } from "@/lib/db/scope";
import { announceLibraryChange } from "@/lib/db/tabSignal";
import { listTexts } from "@/lib/db/texts";
import type { TextRow } from "@/lib/db/types";
import { hasParkedRows, hasUnsyncedRows } from "@/lib/db/unsynced";
import { fetchWithDeadline } from "@/lib/net/fetchWithDeadline";
import {
  readPreferences,
  resetPreferences,
  writePreferenceRecord,
  type LocalPreferences,
} from "@/lib/preferences";
import {
  currentEpoch,
  currentSyncHold,
  holdSync,
  releaseSyncHold,
} from "@/lib/sync/epoch";
import { enqueueAccountWork } from "@/lib/sync/queue";
import {
  fetchAccountSnapshot,
  runAccountSyncUntilQuiet,
  type SyncResult,
} from "@/lib/sync/runSync";
import { useRef, useState, type ChangeEvent, type Dispatch, type RefObject, type SetStateAction } from "react";
import { importNote } from "./importNote";

export type AccountDeps = {
  setStorageNote: (message: string | null) => void;
  showParkedNote: (message: string) => void;
  reloadTextsFromDb: (db: DbScope["db"], userId: string | null) => Promise<void>;
  syncNow: (quiet: boolean, scope: DbScope) => Promise<SyncResult | null>;
  applyPreferencesToUi: (prefs: LocalPreferences, forceDraft?: boolean) => void;
  setTexts: Dispatch<SetStateAction<TextRow[]>>;
  setActiveId: Dispatch<SetStateAction<string | null>>;
  setShowForm: Dispatch<SetStateAction<boolean>>;
  setShowLoginSyncPrompt: Dispatch<SetStateAction<boolean>>;
  setLoginGuestCounts: Dispatch<SetStateAction<GuestDataCounts | null>>;
  loginPrefSnapshotRef: RefObject<LocalPreferences | null>;
  clearLookup: () => void;
  isLoggedIn: boolean;
};

export function useAccount(deps: AccountDeps) {
  const [showImportPrompt, setShowImportPrompt] = useState(false);
  const [showClearBrowserPrompt, setShowClearBrowserPrompt] = useState(false);
  const [showClearAccountPrompt, setShowClearAccountPrompt] = useState(false);
  const [showCloseAccountPrompt, setShowCloseAccountPrompt] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const importPendingRef = useRef<unknown>(null);

  function reopenHoldIf(expected: "login-choice" | "flushing" | "teardown") {
    if (currentSyncHold() === expected) releaseSyncHold();
  }

  async function whileAccountBusy(work: () => Promise<void>) {
    setAccountBusy(true);
    try {
      await work();
    } finally {
      setAccountBusy(false);
    }
  }

  async function handleLoginBringGuest() {
    const scope = captureScope();
    deps.setShowLoginSyncPrompt(false);
    deps.setLoginGuestCounts(null);

    await whileAccountBusy(() =>
      enqueueAccountWork(async () => {
        if (await guestHasData()) {
          try {
            const merged = await mergeGuestIntoActiveDb(scope.db);
            if (!merged.ok) {
              deps.setStorageNote(merged.error);
            } else {
              await deps.reloadTextsFromDb(scope.db, scope.userId);
              const reassigned = merged.reassigned
                ? ` ${merged.reassigned} kept under a new id because that id was already in the account with different text.`
                : "";
              deps.setStorageNote(
                `Moved ${merged.counts.texts} texts, ${merged.counts.lookups} lookups, and ${merged.counts.contexts} context sentences into this account.${reassigned}`,
              );
            }
          } catch {
            deps.setStorageNote("Could not move data from before sign-in.");
          }
        }

        reopenHoldIf("login-choice");
        await deps.syncNow(false, captureScope());
      }),
    );
  }

  async function handleLoginDiscardGuest() {
    deps.setShowLoginSyncPrompt(false);
    deps.setLoginGuestCounts(null);

    await whileAccountBusy(() =>
      enqueueAccountWork(async () => {
        try {
          await clearGuestDatabase();
          deps.setStorageNote("Discarded browser data from before sign-in.");
        } catch {
          deps.setStorageNote("Could not discard browser data.");
        }

        reopenHoldIf("login-choice");
        await deps.syncNow(true, captureScope());
      }),
    );
  }

  async function handleLoginCancelGuest() {
    // Abort sign-in: leave guest data alone, do not sync, sign out.
    const scope = captureScope();
    deps.setShowLoginSyncPrompt(false);
    deps.setLoginGuestCounts(null);
    holdSync("teardown");
    const snapshot = deps.loginPrefSnapshotRef.current;
    if (snapshot) {
      writePreferenceRecord(snapshot);
      deps.applyPreferencesToUi(snapshot);
    }
    await whileAccountBusy(() =>
      enqueueAccountWork(async () => {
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
          deps.setStorageNote("Could not cancel sign-in.");
        }
      }),
    );
  }

  async function requestSignOut() {
    const scope = captureScope();
    await whileAccountBusy(async () => {
      if (!scope.userId) {
        try {
          await signOut();
        } catch {
          deps.setStorageNote("Could not sign out.");
        }
        return;
      }

      holdSync("flushing");
      const epoch = currentEpoch();
      await enqueueAccountWork(async () => {
        let flushed = await runAccountSyncUntilQuiet(scope.db, epoch);
        let stillUnsynced = flushed.ok ? await hasUnsyncedRows(scope.db) : true;
        if (flushed.ok && stillUnsynced && !flushed.aborted) {
          flushed = await runAccountSyncUntilQuiet(scope.db, epoch);
          stillUnsynced = flushed.ok ? await hasUnsyncedRows(scope.db) : true;
        }
        if (flushed.aborted || !flushed.ok || stillUnsynced) {
          if (!flushed.aborted) {
            deps.setStorageNote(
              flushed.error ??
                "Could not sign out because local changes are still unsynced.",
            );
          }
          reopenHoldIf("flushing");
          return;
        }
        if (await hasParkedRows(scope.db)) {
          deps.setStorageNote(
            "Could not sign out because some items never reached your account. Delete them or try again, then sign out.",
          );
          reopenHoldIf("flushing");
          return;
        }

        holdSync("teardown");
        try {
          await clearActiveDatabase(scope.db);
          announceLibraryChange(scope.userId);
        } catch {
          reopenHoldIf("teardown");
          deps.setStorageNote("Could not sign out.");
          return;
        }
        try {
          await signOut();
        } catch {
          reopenHoldIf("teardown");
          deps.setStorageNote("Could not sign out.");
        }
      });
    });
  }

  async function confirmClearBrowser() {
    setShowClearBrowserPrompt(false);
    const scope = captureScope();
    try {
      await clearGuestDatabase();
      announceLibraryChange(null);
      deps.applyPreferencesToUi(resetPreferences(), true);
      await deps.reloadTextsFromDb(scope.db, scope.userId);
      deps.setStorageNote("Cleared all data stored in this browser.");
    } catch {
      deps.setStorageNote("Could not clear browser data.");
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
        if (response.status === 403) {
          reopenHoldIf("teardown");
          deps.setStorageNote(
            "Could not clear account data. Sign in again, then retry.",
          );
          return;
        }
        if (!response.ok) {
          reopenHoldIf("teardown");
          deps.setStorageNote("Could not clear account data on the server.");
          return;
        }
        await clearActiveDatabase(scope.db);
        announceLibraryChange(scope.userId);
        deps.applyPreferencesToUi(resetPreferences(), true);
        await deps.reloadTextsFromDb(scope.db, scope.userId);
        reopenHoldIf("teardown");
        deps.setStorageNote("Cleared account data from this browser and the server.");
      } catch {
        reopenHoldIf("teardown");
        deps.setStorageNote("Could not clear account data.");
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
          deps.setStorageNote(
            result.error.message ||
              "Could not close the account. Try signing in again, then retry.",
          );
          return;
        }
        await clearActiveDatabase(scope.db);
        announceLibraryChange(scope.userId);
        deps.applyPreferencesToUi(resetPreferences(), true);
        deps.setStorageNote("Account closed and personal data removed.");
      } catch {
        reopenHoldIf("teardown");
        deps.setStorageNote(
          "Could not close the account. Try signing in again, then retry.",
        );
      }
    });
  }

  async function handleExport() {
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
      deps.setStorageNote(null);
    } catch {
      deps.setStorageNote("Could not export data from this browser.");
    }
  }

  async function applyImport(parsed: unknown, signedIn: boolean): Promise<void> {
    const scope = captureScope();
    if (!scopeWritable(scope)) {
      deps.setStorageNote("Could not import because the account changed.");
      return;
    }
    let remote: Awaited<ReturnType<typeof fetchAccountSnapshot>> = null;
    if (signedIn) {
      remote = await fetchAccountSnapshot();
      if (!remote) {
        deps.setStorageNote("Could not import because the account could not be read.");
        return;
      }
      if (!scopeWritable(scope)) {
        deps.setStorageNote("Could not import because the account changed.");
        return;
      }
    }
    const result = await importGuestData(scope.db, parsed);
    if (!result.ok) {
      deps.setStorageNote(result.error);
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
    deps.setTexts(rows);
    deps.applyPreferencesToUi(readPreferences(), true);
    if (rows.length > 0) {
      deps.setActiveId(rows[rows.length - 1]!.id);
      deps.setShowForm(false);
    } else {
      deps.setActiveId(null);
      deps.setShowForm(true);
    }
    deps.clearLookup();

    let note = importNote(result);
    let retry = false;
    if (signedIn) {
      try {
        const synced = await deps.syncNow(true, captureScope());
        if (!synced || synced.aborted || !synced.ok) {
          note = `${note} ${synced?.error ?? "Could not sync to your account."}`;
          retry = Boolean(synced?.limitError || synced?.parkedNote);
        } else if (synced.pullFailed) {
          note = `${note} Uploaded this file, but the account could not be fully downloaded.`;
        } else if (synced.parkedNote) {
          note = `${note} ${synced.parkedNote}`;
          retry = true;
        } else {
          note = `${note} Replaced the account with this file.`;
        }
      } catch {
        note = `${note} Could not sync to your account.`;
      }
    }
    if (retry) deps.showParkedNote(note);
    else deps.setStorageNote(note);
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (deps.isLoggedIn) {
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
    const scope = captureScope();
    await enqueueAccountWork(async () => {
      if (!scopeWritable(scope)) {
        deps.setStorageNote("Could not import because the account changed.");
        return;
      }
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
    handleLoginBringGuest,
    handleLoginDiscardGuest,
    handleLoginCancelGuest,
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
