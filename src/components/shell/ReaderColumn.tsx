"use client";

import { ReaderPage } from "@/components/ReaderPage";
import {
  BinIcon,
  PageFirstIcon,
  PageLastIcon,
  PageNextIcon,
  PagePrevIcon,
  PenIcon,
  PlusIcon,
} from "./icons";
import { InfoNotice, LegalNotice } from "./ReaderNotices";
import { TextForm } from "./TextForm";
import { TextSwitcher } from "./TextSwitcher";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { ChromeApi } from "./useChrome";
import type { LibraryModel } from "./useLibrary";
import type { LookupModel } from "./useLookup";

type ReaderColumnProps = {
  reading: boolean;
  library: LibraryModel;
  chrome: ChromeApi;
  lookup: LookupModel;
  children: ReactNode;
};

export function ReaderColumn({
  reading,
  library,
  chrome,
  lookup,
  children,
}: ReaderColumnProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeText = library.activeText;
  const viewKey = chrome.showInfo
    ? "info"
    : chrome.showLegal
      ? "legal"
      : library.showForm
        ? "form"
        : `${library.activeId ?? ""}:${library.pageIndex}`;

  useLayoutEffect(() => {
    bodyRef.current?.scrollTo(0, 0);
  }, [viewKey]);
  const showForm = library.showForm;
  const switcherLabel = showForm
    ? "Back to a text…"
    : activeText
      ? `${activeText.title} (${activeText.languageLabel})`
      : "Open text";

  return (
    <section
      id="reader-panel"
      className="panel panel--reader"
      aria-label={
        chrome.showInfo
          ? "About Glossamer"
          : chrome.showLegal
            ? "Legal notice"
            : "Text"
      }
    >
      {chrome.showOverlay ? (
        <div className="info-panel__toolbar">
          <button
            type="button"
            className="btn btn--quiet info-panel__close"
            aria-label="Close"
            onClick={() => {
              if (chrome.showInfo) chrome.closeInfo();
              else chrome.closeLegal();
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      ) : null}
      {!chrome.showOverlay ? (
        <div className="reader-toolbar">
          {library.texts.length > 0 ? (
            <>
              <TextSwitcher
                texts={library.texts}
                activeId={library.activeId}
                showForm={showForm}
                label={switcherLabel}
                title={
                  showForm || !activeText ? undefined : switcherLabel
                }
                onSelect={(id) => {
                  library.openText(id);
                }}
              />
              <div className="reader-toolbar__text-actions">
                <button
                  type="button"
                  className="btn btn--quiet reader-toolbar__icon"
                  aria-label="New text"
                  onClick={library.startNewText}
                >
                  <PlusIcon />
                </button>
                {reading ? (
                  <>
                    <button
                      type="button"
                      className="btn btn--quiet reader-toolbar__icon"
                      aria-label="Edit text"
                      onClick={library.startEditText}
                    >
                      <PenIcon />
                    </button>
                    <button
                      type="button"
                      className="btn btn--quiet reader-toolbar__icon"
                      aria-label="Remove text"
                      onClick={() => library.setShowRemoveTextPrompt(true)}
                    >
                      <BinIcon />
                    </button>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
          {reading && library.pages.length > 1 ? (
            <div className="reader-pager">
              <button
                type="button"
                className="btn btn--ghost reader-pager__btn"
                aria-label="First page"
                disabled={library.pageIndex === 0}
                onClick={() => library.showPage(0)}
              >
                <PageFirstIcon />
              </button>
              <button
                type="button"
                className="btn btn--ghost reader-pager__btn"
                aria-label="Previous page"
                disabled={library.pageIndex === 0}
                onClick={() => library.showPage(library.pageIndex - 1)}
              >
                <PagePrevIcon />
              </button>
              <span className="reader-meta">
                Page {library.pageIndex + 1} of {library.pages.length}
              </span>
              <button
                type="button"
                className="btn btn--ghost reader-pager__btn"
                aria-label="Next page"
                disabled={library.pageIndex >= library.pages.length - 1}
                onClick={() => library.showPage(library.pageIndex + 1)}
              >
                <PageNextIcon />
              </button>
              <button
                type="button"
                className="btn btn--ghost reader-pager__btn"
                aria-label="Last page"
                disabled={library.pageIndex >= library.pages.length - 1}
                onClick={() => library.showPage(library.pages.length - 1)}
              >
                <PageLastIcon />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="panel__body" ref={bodyRef}>
        {children}
        {chrome.showInfo ? (
          <InfoNotice />
        ) : chrome.showLegal ? (
          <LegalNotice />
        ) : showForm ? (
          <TextForm
            draft={library.draft}
            isSignedIn={library.isSignedIn}
            canCancel={Boolean(activeText)}
            editing={library.editingId !== null}
            onSubmit={(event) => {
              void library.handleSubmit(event);
            }}
            onCancel={library.cancelDraft}
          />
        ) : activeText && library.currentPage ? (
          <ReaderPage
            content={library.currentPage.content}
            language={activeText.language}
            highlight={lookup.lastClicked}
            highlighting={library.highlighting}
            onWordClick={(word, startInPage) => {
              void lookup.handleWordClick(word, startInPage);
            }}
          />
        ) : (
          <p className="field__hint">No text open yet.</p>
        )}
      </div>
    </section>
  );
}
