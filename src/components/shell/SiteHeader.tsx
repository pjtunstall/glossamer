"use client";

import { AuthControls } from "@/components/AuthControls";
import { BrandMark } from "@/components/BrandMark";
import { useId, useRef, useState, type ToggleEvent } from "react";
import { BookIcon, SearchIcon } from "./icons";
import { PaletteMenu } from "./PaletteMenu";
import type { AccountModel } from "./useAccount";
import type { ChromeApi } from "./useChrome";
import type { LibraryModel } from "./useLibrary";
import type { LookupModel } from "./useLookup";

type OAuthFlags = { github: boolean; google: boolean };

type SiteHeaderProps = {
  oauth: OAuthFlags;
  defsVisible: boolean;
  reading: boolean;
  library: LibraryModel;
  chrome: ChromeApi;
  lookup: LookupModel;
  account: AccountModel;
};

export function SiteHeader({
  oauth,
  defsVisible,
  reading,
  library,
  chrome,
  lookup,
  account,
}: SiteHeaderProps) {
  const menuId = useId();
  const importInputId = useId();
  const importInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const waiting =
    lookup.lookupLoading ||
    library.sessionPending ||
    account.accountBusy ||
    authBusy ||
    (library.showForm &&
      !library.draft.languages &&
      !library.draft.loadError);

  function closeMenu() {
    menuRef.current?.hidePopover();
  }

  return (
    <header className="site-header">
      <h1 className="brand">
        <BrandMark
          className={
            waiting ? "brand__mark brand__mark--busy" : "brand__mark"
          }
        />
        <span>Glossamer</span>
      </h1>
      <div className="header-actions">
        <button
          type="button"
          className="btn btn--quiet header-info header-defs-toggle"
          aria-pressed={defsVisible}
          aria-controls="definitions-panel"
          aria-label={defsVisible ? "Hide definitions" : "Show definitions"}
          onClick={() => chrome.toggleDefs()}
        >
          <span className="header-info__glyph" aria-hidden="true">
            <BookIcon />
          </span>
        </button>
        {reading ? (
          <>
            <span className="header-gap" aria-hidden="true" />
            <button
              type="button"
              className="btn btn--quiet header-info"
              aria-pressed={chrome.showWordSearch}
              aria-controls="definitions-panel"
              aria-label={
                chrome.showWordSearch ? "Close word search" : "Search for a word"
              }
              onClick={() => {
                if (chrome.showWordSearch) {
                  chrome.setShowWordSearch(false);
                  return;
                }
                chrome.setDefsOpen(true);
                chrome.setShowWordSearch(true);
                lookup.clearTryAlternativeSeed();
              }}
            >
              <span className="header-info__glyph" aria-hidden="true">
                <SearchIcon />
              </span>
            </button>
          </>
        ) : null}
        <span className="header-gap" aria-hidden="true" />
        <button
          type="button"
          className="btn btn--quiet header-info header-info--doc"
          aria-pressed={chrome.showInfo}
          aria-label={chrome.showInfo ? "Close info" : "About Glossamer"}
          onClick={() => {
            if (chrome.showInfo) chrome.closeInfo();
            else chrome.openInfo();
          }}
        >
          <span className="header-info__glyph" aria-hidden="true">
            i
          </span>
        </button>
        <span className="header-gap" aria-hidden="true" />
        <button
          type="button"
          className="btn btn--quiet header-info header-info--doc"
          aria-pressed={chrome.showLegal}
          aria-label={chrome.showLegal ? "Close legal notice" : "Legal notice"}
          onClick={() => {
            if (chrome.showLegal) chrome.closeLegal();
            else chrome.openLegal();
          }}
        >
          <span
            className="header-info__glyph header-info__glyph--scales"
            aria-hidden="true"
          >
            ⚖
          </span>
        </button>
        <span className="header-gap" aria-hidden="true" />
        <AuthControls
          githubConfigured={oauth.github}
          googleConfigured={oauth.google}
          onSignOutRequest={account.requestSignOut}
          signOutPending={account.accountBusy}
          onBusyChange={setAuthBusy}
        />
        <span className="header-gap" aria-hidden="true" />
        <button
          type="button"
          className="btn btn--quiet header-menu__trigger"
          popoverTarget={menuId}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          aria-label={menuOpen ? "Close menu" : "Open menu"}
        >
          <span className="header-menu__icon" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
        <div
          ref={menuRef}
          id={menuId}
          popover="auto"
          className="header-menu"
          aria-label="App menu"
          onToggle={(event: ToggleEvent<HTMLDivElement>) => {
            setMenuOpen(event.newState === "open");
          }}
        >
          <button
            type="button"
            className="header-menu__item"
            aria-pressed={library.highlighting}
            onClick={library.toggleHighlighting}
          >
            {library.highlighting ? "Don't highlight" : "Highlight"}
          </button>
          <PaletteMenu
            palette={library.palette}
            onChoose={library.choosePalette}
            onPicked={closeMenu}
          />
          <button
            type="button"
            className="header-menu__item"
            onClick={() => {
              closeMenu();
              void account.handleExport();
            }}
          >
            Export
          </button>
          <button
            type="button"
            className="header-menu__item"
            onClick={() => {
              closeMenu();
              importInputRef.current?.click();
            }}
          >
            Import
          </button>
          {library.isSignedIn ? (
            <>
              <button
                type="button"
                className="header-menu__item"
                onClick={() => {
                  closeMenu();
                  account.setShowClearAccountPrompt(true);
                }}
              >
                Clear data
              </button>
              <button
                type="button"
                className="header-menu__item"
                onClick={() => {
                  closeMenu();
                  account.setShowCloseAccountPrompt(true);
                }}
              >
                Close account
              </button>
            </>
          ) : (
            <button
              type="button"
              className="header-menu__item"
              onClick={() => {
                closeMenu();
                account.setShowClearBrowserPrompt(true);
              }}
            >
              Clear data
            </button>
          )}
          <button
            type="button"
            className="header-menu__item header-menu__item--doc"
            aria-pressed={chrome.showInfo}
            onClick={() => {
              closeMenu();
              if (chrome.showInfo) chrome.closeInfo();
              else chrome.openInfo();
            }}
          >
            About
          </button>
          <button
            type="button"
            className="header-menu__item header-menu__item--doc"
            aria-pressed={chrome.showLegal}
            onClick={() => {
              closeMenu();
              if (chrome.showLegal) chrome.closeLegal();
              else chrome.openLegal();
            }}
          >
            Legal
          </button>
        </div>
        <input
          ref={importInputRef}
          id={importInputId}
          type="file"
          accept="application/json,.json"
          className="visually-hidden"
          onChange={(event) => {
            void account.handleImportFile(event);
          }}
        />
      </div>
    </header>
  );
}
