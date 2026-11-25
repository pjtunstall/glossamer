"use client";

import { AccountDialogs } from "@/components/app/AccountDialogs";
import { DefinitionsColumn } from "@/components/app/DefinitionsColumn";
import { LoadingScreen } from "@/components/app/LoadingScreen";
import { ReaderColumn } from "@/components/app/ReaderColumn";
import { SiteHeader } from "@/components/app/SiteHeader";
import { StorageBanner } from "@/components/app/StorageBanner";
import { useAccount } from "@/components/app/useAccount";
import { useChrome } from "@/components/app/useChrome";
import { useLibrary, type RemoteLibrarySink } from "@/components/app/useLibrary";
import { useLookup } from "@/components/app/useLookup";
import { useStorageNote } from "@/components/app/useStorageNote";
import { useLayoutEffect, useRef } from "react";

type AppShellProps = {
  oauth: { github: boolean; google: boolean };
};

export function AppShell({ oauth }: AppShellProps) {
  const note = useStorageNote();
  const chrome = useChrome();
  const remoteLibrary = useRef<RemoteLibrarySink | null>(null);
  const library = useLibrary({ note, chrome, remoteLibrary });
  const lookup = useLookup({
    activeText: library.activeText,
    activeId: library.activeId,
    activeIdRef: library.activeIdRef,
    currentPage: library.currentPage,
    performSync: library.performSync,
    releaseParkedNote: library.releaseParkedNote,
    setStorageNote: note.setStorageNote,
    setDefsOpen: chrome.setDefsOpen,
    setShowWordSearch: chrome.setShowWordSearch,
  });
  useLayoutEffect(() => {
    remoteLibrary.current = {
      onTextMissing: lookup.onTextMissing,
      onHistory: lookup.onHistory,
    };
  }, [lookup.onTextMissing, lookup.onHistory]);
  const account = useAccount({
    setStorageNote: note.setStorageNote,
    showParkedNote: note.showParkedNote,
    reloadTextsFromDb: library.reloadTextsFromDb,
    syncNow: library.syncNow,
    applyPreferencesToUi: library.applyPreferencesToUi,
    setTexts: library.setTexts,
    setActiveId: library.setActiveId,
    setShowForm: library.setShowForm,
    setShowLoginSyncPrompt: library.setShowLoginSyncPrompt,
    setLoginGuestCounts: library.setLoginGuestCounts,
    loginPrefSnapshotRef: library.loginPrefSnapshotRef,
    clearLookup: lookup.clearLookup,
    isLoggedIn: library.isLoggedIn,
  });

  if (!library.ready) return <LoadingScreen />;

  const choosingLanguage = library.showForm;
  const defsVisible = chrome.defsOpen || choosingLanguage;
  const reading = Boolean(library.activeText && !library.showForm);

  return (
    <div className="app">
      <AccountDialogs library={library} account={account} />
      <SiteHeader
        oauth={oauth}
        defsVisible={defsVisible}
        reading={reading}
        library={library}
        chrome={chrome}
        lookup={lookup}
        account={account}
      />
      {library.storageNote ? (
        <StorageBanner
          note={library.storageNote}
          retry={library.noteRetry}
          onRetry={() => {
            void library.retryParked();
          }}
          onDismiss={() => library.setStorageNote(null)}
        />
      ) : null}
      <div className={defsVisible ? "panels" : "panels panels--defs-closed"}>
        <DefinitionsColumn
          choosingLanguage={choosingLanguage}
          reading={reading}
          library={library}
          chrome={chrome}
          lookup={lookup}
        />
        <ReaderColumn
          reading={reading}
          library={library}
          chrome={chrome}
          lookup={lookup}
        />
      </div>
    </div>
  );
}
