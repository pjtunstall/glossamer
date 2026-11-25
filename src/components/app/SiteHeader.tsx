"use client";

import {
  AuthControls,
  type AuthControlsHandle,
} from "@/components/AuthControls";
import { BrandMark } from "@/components/BrandMark";
import { useId, useRef, useState, type ToggleEvent } from "react";
import { BookIcon, SearchIcon } from "./icons";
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
  const authControlsRef = useRef<AuthControlsHandle>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const anyProvider = oauth.github || oauth.google;

  function closeMenu() {
    menuRef.current?.hidePopover();
  }

  return (
    <header className="site-header">
      <h1 className="brand">
        <BrandMark className="brand__mark" />
        <span>Glossamer</span>
      </h1>
      <div className="header-actions">
        <button
          type="button"
          className="btn btn--quiet header-info header-defs-toggle"
          aria-pressed={defsVisible}
          aria-controls="definitions-panel"
          aria-label={defsVisible ? "Hide definitions" : "Show definitions"}
          onClick={() => chrome.setDefsOpen((open) => !open)}
        >
          <span className="header-info__glyph" aria-hidden="true">
            <BookIcon />
          </span>
        </button>
        {reading ? (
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
        ) : null}
        <button
          type="button"
          className="btn btn--quiet header-info"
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
        <button
          type="button"
          className="btn btn--quiet header-info"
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
        <AuthControls
          ref={authControlsRef}
          githubConfigured={oauth.github}
          googleConfigured={oauth.google}
          onSignOutRequest={account.requestSignOut}
        />
        <button
          type="button"
          className="btn btn--quiet header-menu__trigger"
          popoverTarget={menuId}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          aria-label="Open menu"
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
          {library.isLoggedIn ? (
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
              {!library.sessionPending ? (
                <button
                  type="button"
                  className="header-menu__item header-menu__item--auth"
                  onClick={() => {
                    closeMenu();
                    void account.requestSignOut();
                  }}
                >
                  Log out
                </button>
              ) : null}
            </>
          ) : (
            <>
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
              {!library.sessionPending ? (
                <button
                  type="button"
                  className="header-menu__item header-menu__item--auth"
                  disabled={!anyProvider}
                  title={
                    anyProvider
                      ? undefined
                      : "Add GitHub or Google OAuth credentials to .env.local"
                  }
                  onClick={() => {
                    closeMenu();
                    authControlsRef.current?.openLogin();
                  }}
                >
                  Log in
                </button>
              ) : null}
            </>
          )}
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
