"use client";

import { ReaderPage } from "@/components/ReaderPage";
import { InfoNotice, LegalNotice } from "./ReaderNotices";
import { TextForm } from "./TextForm";
import { TextSwitcher } from "./TextSwitcher";
import type { ChromeApi } from "./useChrome";
import type { LibraryModel } from "./useLibrary";
import type { LookupModel } from "./useLookup";

type ReaderColumnProps = {
  reading: boolean;
  library: LibraryModel;
  chrome: ChromeApi;
  lookup: LookupModel;
};

export function ReaderColumn({
  reading,
  library,
  chrome,
  lookup,
}: ReaderColumnProps) {
  const activeText = library.activeText;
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
                  library.setActiveId(id);
                  library.setShowForm(false);
                }}
              />
              <button
                type="button"
                className="btn btn--quiet"
                onClick={library.startNewText}
              >
                New text
              </button>
              {reading ? (
                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={() => library.setShowRemoveTextPrompt(true)}
                >
                  Remove text
                </button>
              ) : null}
            </>
          ) : null}
          {reading && library.pages.length > 1 ? (
            <div className="reader-pager">
              {library.pageIndex > 0 ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() =>
                    library.setPageIndex((index) => Math.max(0, index - 1))
                  }
                >
                  Previous
                </button>
              ) : null}
              <span className="reader-meta">
                Page {library.pageIndex + 1} of {library.pages.length}
              </span>
              {library.pageIndex < library.pages.length - 1 ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() =>
                    library.setPageIndex((index) =>
                      Math.min(library.pages.length - 1, index + 1),
                    )
                  }
                >
                  Next
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="panel__body">
        {chrome.showInfo ? (
          <InfoNotice />
        ) : chrome.showLegal ? (
          <LegalNotice />
        ) : showForm ? (
          <TextForm
            draft={library.draft}
            isLoggedIn={library.isLoggedIn}
            canCancel={Boolean(activeText)}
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
