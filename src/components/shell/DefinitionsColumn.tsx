"use client";

import {
  DefinitionAttribution,
  DefinitionPanel,
} from "@/components/DefinitionPanel";
import { LanguageList } from "@/components/LanguageList";
import type { ChromeApi } from "./useChrome";
import type { LibraryModel } from "./useLibrary";
import type { LookupModel } from "./useLookup";

type DefinitionsColumnProps = {
  choosingLanguage: boolean;
  reading: boolean;
  library: LibraryModel;
  chrome: ChromeApi;
  lookup: LookupModel;
};

export function DefinitionsColumn({
  choosingLanguage,
  reading,
  library,
  chrome,
  lookup,
}: DefinitionsColumnProps) {
  const draft = library.draft;
  const activeText = library.activeText;

  return (
    <section
      id="definitions-panel"
      className="panel panel--definition"
      aria-label="Definitions"
    >
      {!choosingLanguage ? (
        <div className="panel-defs__toolbar">
          <button
            type="button"
            className="btn btn--quiet info-panel__close panel-defs__close"
            aria-label="Hide definitions"
            onClick={() => chrome.closeDefs()}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      ) : null}
      <div className="panel__body">
        {choosingLanguage ? (
          <div className="language-panel">
            <p className="language-panel__selected">
              Selected:{" "}
              <strong>
                {draft.selected?.label ?? draft.draftLanguageLabel}
              </strong>
              <span className="language-list__sep" aria-hidden="true">
                |
              </span>
              <span className="language-list__code">{draft.draftLanguage}</span>
            </p>
            <LanguageList
              listId={draft.languageListId}
              matches={draft.matches}
              value={draft.draftLanguage}
              activeIndex={draft.activeIndex}
              loading={!draft.languages && !draft.loadError}
              query={draft.languageQuery}
              onHover={draft.setActiveIndex}
              onChoose={draft.chooseLanguage}
            />
            {draft.loadError ? (
              <p className="field__hint" role="alert">
                {draft.loadError}
              </p>
            ) : null}
          </div>
        ) : (
          <DefinitionPanel
            languageCode={activeText?.language ?? ""}
            languageLabel={activeText?.languageLabel ?? ""}
            lookup={lookup.lookup}
            loading={lookup.lookupLoading}
            loadingLemma={lookup.loadingLemma}
            history={lookup.history}
            tryAlternativeSeed={lookup.tryAlternativeSeed}
            showWordSearch={chrome.showWordSearch}
            onOpenLemma={(word) => {
              void lookup.handleOpenLemma(word);
            }}
            onRetry={() => {
              void lookup.handleRetry();
            }}
            onTryAlternative={(word) => {
              void lookup.handleTryAlternative(word);
            }}
            onWordSearch={(word) => {
              void lookup.handleWordSearch(word);
            }}
            onSelectHistory={(row) => {
              void lookup.handleSelectHistory(row);
            }}
            onDeleteHistory={(row) => {
              void lookup.handleDeleteHistory(row);
            }}
            historyHasMore={lookup.historyHasMore}
            historyLoadingMore={lookup.historyLoadingMore}
            historyScrollKey={lookup.historyScrollKey}
            onLoadMoreHistory={() => {
              void lookup.loadMoreHistory();
            }}
            onBackToHistory={lookup.backToHistory}
            onBackToPrevious={lookup.backToPrevious}
            onCloseWordSearch={() => chrome.setShowWordSearch(false)}
          />
        )}
      </div>
      {reading && lookup.lookup?.status === "found" ? (
        <DefinitionAttribution />
      ) : null}
    </section>
  );
}
