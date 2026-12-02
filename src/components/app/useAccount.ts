"use client";

import type { AccountImportResponse } from "@/app/api/account/import/route";
import { deleteUser, signOut, useSession } from "@/lib/auth-client";
import { clearActiveDatabase, clearGuestDatabase } from "@/lib/db/clearAll";
import {
  exportGuestData,
  importGuestData,
  parseExportPayload,
} from "@/lib/db/exportImport";
import {
  guestHasData,
  mergeGuestIntoActiveDb,
  type GuestDataCounts,
} from "@/lib/db/mergeGuest";
import { captureScope, scopeWritable, type DbScope } from "@/lib/db/scope";
import { announceLibraryChange } from "@/lib/db/tabSignal";
import { listTexts } from "@/lib/db/texts";
import type { ContextRow, LookupRow, TextRow } from "@/lib/db/types";
import {
  hasParkedRows,
  hasUnsyncedRows,
  writeSyncMeta,
} from "@/lib/db/unsynced";
import { fetchSyncTransport, transportMessage } from "@/lib/sync/transport";
import {
  clearPendingFreshAction,
  readPendingFreshAction,
  writePendingFreshAction,
  type PendingFreshAction,
} from "@/lib/pendingFreshAction";
import {
  readPreferences,
  resetPreferences,
  writePreferenceRecord,
  type LocalPreferences,
} from "@/lib/preferences";
import {
  resolveReauthProviders,
  startSocialSignIn,
  type OAuthFlags,
  type OAuthProviderId,
} from "@/lib/reauthProviders";
import { sessionIsFresh } from "@/lib/sessionFresh";
import {
  currentEpoch,
  currentSyncHold,
  holdSync,
  releaseSyncHold,
} from "@/lib/sync/epoch";
import { enqueueAccountWork } from "@/lib/sync/queue";
import {
  runAccountSyncUntilQuiet,
  type SyncResult,
} from "@/lib/sync/runSync";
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

async function readServerError(
  response: Response | undefined,
): Promise<string | null> {
  if (!response) return null;
  try {
    const payload = (await response.json()) as { error?: unknown };
    return typeof payload.error === "string" && payload.error
      ? payload.error
      : null;
  } catch {
    return null;
  }
}

export type AccountDeps = {
  setStorageNote: (message: string | null) => void;
  showParkedNote: (message: string) => void;
  reloadTextsFromDb: (db: DbScope["db"], userId: string | null) => Promise<void>;
  syncNow: (quiet: boolean, scope: DbScope) => Promise<SyncResult | null>;
  applyPreferencesToUi: (prefs: LocalPreferences, forceDraft?: boolean) => void;
  setTexts: Dispatch<SetStateAction<TextRow[]>>;
  setActiveId: Dispatch<SetStateAction<string | null>>;
  setShowForm: Dispatch<SetStateAction<boolean>>;
  setShowSignInSyncPrompt: Dispatch<SetStateAction<boolean>>;
  setSignInGuestCounts: Dispatch<SetStateAction<GuestDataCounts | null>>;
  signInPrefSnapshotRef: RefObject<LocalPreferences | null>;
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

  function reopenHoldIf(expected: "sign-in-choice" | "flushing" | "teardown") {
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
    const scope = captureScope();
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);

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

        reopenHoldIf("sign-in-choice");
        await deps.syncNow(false, captureScope());
      }),
    );
  }

  async function handleSignInDiscardGuest() {
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);

    await whileAccountBusy(() =>
      enqueueAccountWork(async () => {
        try {
          await clearGuestDatabase();
          deps.setStorageNote("Discarded browser data from before sign-in.");
        } catch {
          deps.setStorageNote("Could not discard browser data.");
        }

        reopenHoldIf("sign-in-choice");
        await deps.syncNow(true, captureScope());
      }),
    );
  }

  async function handleSignInCancelGuest() {
    // Abort sign-in: leave guest data and the local account copy, do not sync, sign out.
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);
    holdSync("teardown");
    const snapshot = deps.signInPrefSnapshotRef.current;
    if (snapshot) {
      writePreferenceRecord(snapshot);
      deps.applyPreferencesToUi(snapshot);
    }
    await whileAccountBusy(() =>
      enqueueAccountWork(async () => {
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
        let flushed = await runAccountSyncUntilQuiet(scope.db, epoch, undefined, {
          retryTransient: false,
        });
        let stillUnsynced = flushed.ok ? await hasUnsyncedRows(scope.db) : true;
        if (flushed.ok && stillUnsynced && !flushed.aborted) {
          flushed = await runAccountSyncUntilQuiet(scope.db, epoch, undefined, {
            retryTransient: false,
          });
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

  async function performClearAccountData() {
    const scope = captureScope();
    holdSync("teardown");
    await enqueueAccountWork(async () => {
      try {
        const result = await fetchSyncTransport(
          "/api/account/data",
          { method: "DELETE" },
          { action: "clear", retry: false },
        );
        if (!result.ok) {
          reopenHoldIf("teardown");
          if (result.response?.status === 403) {
            deps.setStorageNote("Could not clear account data. Try again.");
            return;
          }
          const server = await readServerError(result.response);
          deps.setStorageNote(
            server ?? transportMessage("clear", result.failure),
          );
          return;
        }
        const response = result.response;
        const payload = (await response.json()) as {
          accountEpoch?: number;
          cursor?: number;
        };
        await clearActiveDatabase(scope.db);
        if (
          typeof payload.accountEpoch === "number" &&
          typeof payload.cursor === "number"
        ) {
          await writeSyncMeta(scope.db, payload.accountEpoch, payload.cursor);
        }
        announceLibraryChange(scope.userId);
        deps.applyPreferencesToUi(resetPreferences(), true);
        await deps.reloadTextsFromDb(scope.db, scope.userId);
        reopenHoldIf("teardown");
        deps.setStorageNote(
          "Cleared account data from this browser and the server.",
        );
      } catch {
        reopenHoldIf("teardown");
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
    const scope = captureScope();
    holdSync("teardown");
    await enqueueAccountWork(async () => {
      try {
        const result = await deleteUser();
        if (result.error) {
          reopenHoldIf("teardown");
          deps.setStorageNote("Could not close the account. Try again.");
          return;
        }
        await clearActiveDatabase(scope.db);
        announceLibraryChange(scope.userId);
        deps.applyPreferencesToUi(resetPreferences(), true);
        deps.setStorageNote("Account closed and personal data removed.");
      } catch {
        reopenHoldIf("teardown");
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
    deps.setShowSignInSyncPrompt(false);
    deps.setSignInGuestCounts(null);
    reopenHoldIf("sign-in-choice");
    if (pending === "close-account") {
      void performCloseAccount();
    } else {
      void performClearAccountData();
    }
    // Resume once after OAuth return when the library and session are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    deps.libraryReady,
    deps.isSignedIn,
    sessionPending,
    sessionCreatedAt,
  ]);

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

  async function applyImport(raw: unknown, signedIn: boolean): Promise<void> {
    const scope = captureScope();
    if (!scopeWritable(scope)) {
      deps.setStorageNote("Could not import because the account changed.");
      return;
    }

    if (!signedIn) {
      const result = await importGuestData(scope.db, raw);
      if (!result.ok) {
        deps.setStorageNote(result.error);
        return;
      }
      announceLibraryChange(scope.userId);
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
      deps.setStorageNote(importNote(result));
      return;
    }

    // Signed-in import: validate locally first so oversized/invalid files fail
    // immediately without leaving the server or local database half-replaced.
    const parsed = parseExportPayload(raw);
    if (!parsed.ok) {
      deps.setStorageNote(parsed.error);
      return;
    }

    const result = await fetchSyncTransport(
      "/api/account/import",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(raw),
      },
      { action: "import", retry: false },
    );
    if (!result.ok) {
      const server = await readServerError(result.response);
      deps.setStorageNote(server ?? transportMessage("import", result.failure));
      return;
    }
    const response = result.response;

    let payload: AccountImportResponse;
    try {
      payload = (await response.json()) as AccountImportResponse;
    } catch {
      deps.setStorageNote("Could not import that file into your account.");
      return;
    }

    if (!response.ok || !payload.ok) {
      deps.setStorageNote(
        !payload.ok ? payload.error : "Could not import that file into your account.",
      );
      return;
    }

    if (!scopeWritable(scope)) {
      deps.setStorageNote("Could not finish local update because the account changed.");
      return;
    }

    const textRevMap = new Map(
      payload.revs.texts.map((item) => [item.id, item.rev]),
    );
    const lookupRevMap = new Map(
      payload.revs.lookups.map((item) => [item.id, item.rev]),
    );
    const contextRevMap = new Map(
      payload.revs.contexts.map((item) => [item.id, item.rev]),
    );

    const syncedTexts: TextRow[] = parsed.value.texts.map((row) => ({
      ...row,
      synced_at: payload.syncedAt,
      base_rev: textRevMap.get(row.id) ?? 0,
    }));
    const syncedLookups: LookupRow[] = parsed.value.lookups.map((row) => ({
      ...row,
      synced_at: payload.syncedAt,
      base_rev: lookupRevMap.get(row.id) ?? 0,
    }));
    const syncedContexts: ContextRow[] = parsed.value.contexts.map((row) => ({
      ...row,
      synced_at: payload.syncedAt,
      base_rev: contextRevMap.get(row.id) ?? 0,
    }));

    await scope.db.transaction(
      "rw",
      [
        scope.db.texts,
        scope.db.lookups,
        scope.db.contexts,
        scope.db.deletions,
        scope.db.meta,
      ],
      async () => {
        await Promise.all([
          scope.db.texts.clear(),
          scope.db.lookups.clear(),
          scope.db.contexts.clear(),
          scope.db.deletions.clear(),
          scope.db.meta.clear(),
        ]);
        if (syncedTexts.length > 0) await scope.db.texts.bulkPut(syncedTexts);
        if (syncedLookups.length > 0) {
          await scope.db.lookups.bulkPut(syncedLookups);
        }
        if (syncedContexts.length > 0) {
          await scope.db.contexts.bulkPut(syncedContexts);
        }
        await scope.db.meta.put({
          key: "state",
          account_epoch: payload.accountEpoch,
          last_pulled_rev: payload.cursor,
        });
      },
    );

    if (payload.preferences) {
      const current = readPreferences();
      writePreferenceRecord({
        ...current,
        language: payload.preferences.language,
        languageLabel:
          payload.preferences.languageLabel || payload.preferences.language,
        highlighting: payload.preferences.highlighting,
        palette: payload.preferences.palette === "ash" ? "ash" : "sand",
        updatedAt: payload.preferences.updatedAt,
        dirty: false,
      });
    }

    announceLibraryChange(scope.userId);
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

    const summary = importNote({
      texts: syncedTexts.length,
      lookups: syncedLookups.length,
      contexts: syncedContexts.length,
      skipped: payload.skipped,
    });
    deps.setStorageNote(`${summary} Replaced the account with this file.`);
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
    const scope = captureScope();
    await whileAccountBusy(() =>
      enqueueAccountWork(async () => {
        if (!scopeWritable(scope)) {
          deps.setStorageNote("Could not import because the account changed.");
          return;
        }
        try {
          await applyImport(parsed, true);
        } catch {
          deps.setStorageNote("Could not import that file.");
        }
      }),
    );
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
