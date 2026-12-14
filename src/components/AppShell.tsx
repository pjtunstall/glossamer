"use client";

import { AccountDialogs } from "@/components/shell/AccountDialogs";
import { DefinitionsColumn } from "@/components/shell/DefinitionsColumn";
import { LoadingScreen } from "@/components/shell/LoadingScreen";
import { PanelSplitter } from "@/components/shell/PanelSplitter";
import { ReaderColumn } from "@/components/shell/ReaderColumn";
import { SiteHeader } from "@/components/shell/SiteHeader";
import { StorageBanner } from "@/components/shell/StorageBanner";
import { useAccount } from "@/components/shell/useAccount";
import { useChrome } from "@/components/shell/useChrome";
import { useLibrary, type RemoteLibrarySink } from "@/components/shell/useLibrary";
import { useLookup } from "@/components/shell/useLookup";
import { usePanelSplit } from "@/components/shell/usePanelSplit";
import { useStorageNote } from "@/components/shell/useStorageNote";
import { parseReaderPath, passageHref } from "@/lib/readerPath";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

type AppShellProps = {
  oauth: { github: boolean; google: boolean };
  children: ReactNode;
};

export function AppShell({ oauth, children }: AppShellProps) {
  const pathname = usePathname();
  const passageHrefRef = useRef("/");
  const note = useStorageNote();
  const chrome = useChrome(passageHrefRef);
  const panelsRef = useRef<HTMLDivElement>(null);
  const remoteLibrary = useRef<RemoteLibrarySink | null>(null);
  const library = useLibrary({ note, chrome, remoteLibrary });
  const panelSplit = usePanelSplit(library.showForm);
  const lookup = useLookup({
    store: library.store,
    storeRef: library.storeRef,
    activeText: library.activeText,
    activeId: library.activeId,
    activeIdRef: library.activeIdRef,
    currentPage: library.currentPage,
    setStorageNote: note.setStorageNote,
    setDefsOpen: chrome.setDefsOpen,
    setShowWordSearch: chrome.setShowWordSearch,
  });

  useLayoutEffect(() => {
    remoteLibrary.current = {
      onTextMissing: lookup.onTextMissing,
      onHistory: lookup.onHistory,
      onFocusHistory: lookup.onFocusHistory,
      historyGeneration: lookup.historyGeneration,
    };
  }, [
    lookup.onTextMissing,
    lookup.onHistory,
    lookup.onFocusHistory,
    lookup.historyGeneration,
  ]);

  const account = useAccount({
    storeRef: library.storeRef,
    setStorageNote: note.setStorageNote,
    reloadTextsFromStore: library.reloadTextsFromStore,
    applyPreferencesToUi: library.applyPreferencesToUi,
    setTexts: library.setTexts,
    setActiveId: library.setActiveId,
    setShowForm: library.setShowForm,
    setShowSignInSyncPrompt: library.setShowSignInSyncPrompt,
    setSignInGuestCounts: library.setSignInGuestCounts,
    clearLookup: lookup.clearLookup,
    isSignedIn: library.isSignedIn,
    libraryReady: library.ready,
    oauth,
  });

  useLayoutEffect(() => {
    passageHrefRef.current = library.activeId
      ? passageHref(library.activeId, library.pageIndex + 1)
      : "/";
  }, [library.activeId, library.pageIndex]);

  useEffect(() => {
    const route = parseReaderPath(pathname);
    let title = "Glossamer";
    if (route.kind === "info") title = "About · Glossamer";
    else if (route.kind === "legal") title = "Legal · Glossamer";
    else if (library.showForm) {
      title = library.editingId
        ? `Edit · ${library.activeText?.title ?? "Text"} · Glossamer`
        : "New text · Glossamer";
    } else if (library.activeText) {
      title =
        library.pages.length > 1
          ? `${library.activeText.title} · ${library.pageIndex + 1} · Glossamer`
          : `${library.activeText.title} · Glossamer`;
    }
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    // The address response can arrive after this effect and write the layout
    // title into <head>. Put the reader title back when that happens.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, [
    pathname,
    library.showForm,
    library.editingId,
    library.activeText,
    library.pages.length,
    library.pageIndex,
  ]);

  if (!library.ready) {
    return (
      <>
        {/* About and the legal notice render before the library is ready. Keep that page mounted, and out of the loading screen. */}
        <div hidden>{children}</div>
        <LoadingScreen note={library.loadNote} />
      </>
    );
  }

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
        >
          {children}
        </ReaderColumn>
      </div>
    </div>
  );
}
