"use client";

import { AccountDialogs } from "@/components/app/AccountDialogs";
import { DefinitionsColumn } from "@/components/app/DefinitionsColumn";
import { LoadingScreen } from "@/components/app/LoadingScreen";
import { PanelSplitter } from "@/components/app/PanelSplitter";
import { ReaderColumn } from "@/components/app/ReaderColumn";
import { SiteHeader } from "@/components/app/SiteHeader";
import { StorageBanner } from "@/components/app/StorageBanner";
import { useAccount } from "@/components/app/useAccount";
import { useChrome } from "@/components/app/useChrome";
import { useLibrary, type RemoteLibrarySink } from "@/components/app/useLibrary";
import { useLookup } from "@/components/app/useLookup";
import { usePanelSplit } from "@/components/app/usePanelSplit";
import { useStorageNote } from "@/components/app/useStorageNote";
import { useLayoutEffect, useRef, type CSSProperties } from "react";

type AppShellProps = {
  oauth: { github: boolean; google: boolean };
};

export function AppShell({ oauth }: AppShellProps) {
  const note = useStorageNote();
  const chrome = useChrome();
  const panelsRef = useRef<HTMLDivElement>(null);
  const remoteLibrary = useRef<RemoteLibrarySink | null>(null);
  const library = useLibrary({ note, chrome, remoteLibrary });
  const panelSplit = usePanelSplit(library.showForm);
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
    setShowSignInSyncPrompt: library.setShowSignInSyncPrompt,
    setSignInGuestCounts: library.setSignInGuestCounts,
    signInPrefSnapshotRef: library.signInPrefSnapshotRef,
    clearLookup: lookup.clearLookup,
    isSignedIn: library.isSignedIn,
    libraryReady: library.ready,
    oauth,
  });

  if (!library.ready) return <LoadingScreen note={library.loadNote} />;

  const choosingLanguage = library.showForm;
  const defsVisible = chrome.defsOpen || choosingLanguage;
  const reading = Boolean(library.activeText && !library.showForm);
  const panelClass = [
    "panels",
    defsVisible ? null : "panels--defs-closed",
    choosingLanguage ? "panels--form-aside" : null,
  ]
    .filter(Boolean)
    .join(" ");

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
      <div
        ref={panelsRef}
        className={panelClass}
        style={
          {
            // Unit must live in the custom property; `var(--n)fr` is invalid CSS.
            "--panels-reader-row-fr": `${panelSplit.compactReaderFr}fr`,
            "--panels-defs-row-fr": `${panelSplit.compactDefsFr}fr`,
            "--panels-defs-col-fr": `${panelSplit.wideDefsFr}fr`,
            "--panels-reader-col-fr": `${panelSplit.wideReaderFr}fr`,
            ...(panelSplit.formDefsPx != null
              ? { "--panels-form-defs": `${panelSplit.formDefsPx}px` }
              : null),
          } as CSSProperties
        }
      >
        <DefinitionsColumn
          choosingLanguage={choosingLanguage}
          reading={reading}
          library={library}
          chrome={chrome}
          lookup={lookup}
        />
        <PanelSplitter
          panelsRef={panelsRef}
          split={panelSplit}
          formAside={choosingLanguage}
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
