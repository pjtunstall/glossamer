"use client";

import {
  DefinitionAttribution,
  DefinitionPanel,
} from "@/components/DefinitionPanel";
import { LanguageList } from "@/components/LanguageList";
import { ReaderPage } from "@/components/ReaderPage";
import { MAX_TEXT_CHARS } from "@/lib/config";
import { findExactCodeMatch, findExactLabelMatch } from "@/lib/languages/match";
import {
  ANY_LANGUAGE_CODE,
  ANY_LANGUAGE_LABEL,
  type LanguageOption,
} from "@/lib/languages/types";
import { useLanguages } from "@/lib/languages/useLanguages";
import {
  openLemmaLink,
  runLookup,
  type LookupResult,
} from "@/lib/lookup/runLookup";
import { paginateText } from "@/lib/text/paginate";
import {
  FormEvent,
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";

type SavedText = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

function newId(): string {
  return crypto.randomUUID();
}

const UNTITLED_TITLE = /^Untitled text(?: (\d+))?$/;

function nextUntitledTitle(existing: SavedText[]): string {
  let max = 0;
  for (const text of existing) {
    const match = text.title.match(UNTITLED_TITLE);
    if (!match) continue;
    const n = match[1] ? Number(match[1]) : 1;
    if (n > max) max = n;
  }
  return `Untitled text ${max + 1}`;
}

export function AppShell() {
  const formTitleId = useId();
  const languageFieldId = useId();
  const languageListId = useId();
  const textSwitcherId = useId();

  const [texts, setTexts] = useState<SavedText[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftLanguage, setDraftLanguage] = useState(ANY_LANGUAGE_CODE);
  const [draftLanguageLabel, setDraftLanguageLabel] =
    useState(ANY_LANGUAGE_LABEL);
  const [draftContent, setDraftContent] = useState("");
  const [languageQuery, setLanguageQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);

  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lastClicked, setLastClicked] = useState<string | null>(null);
  /** Last alternative the user typed on a not-found form (survives loading remount). */
  const [tryAlternativeSeed, setTryAlternativeSeed] = useState<string | null>(
    null,
  );

  const choosingLanguage = showForm;
  const { languages, matches, loadError, findByCode } =
    useLanguages(languageQuery);

  const activeText = texts.find((text) => text.id === activeId) ?? null;

  const pages = useMemo(() => {
    if (!activeText) return [];
    return paginateText(activeText.content, activeText.language);
  }, [activeText]);

  const currentPage = pages[pageIndex] ?? null;

  useEffect(() => {
    setActiveIndex(0);
  }, [languageQuery]);

  useEffect(() => {
    const selected = findByCode(draftLanguage);
    if (selected) setDraftLanguageLabel(selected.label);
  }, [draftLanguage, languages]);

  useEffect(() => {
    setPageIndex(0);
    setLookup(null);
    setLastClicked(null);
  }, [activeId]);

  useEffect(() => {
    if (pageIndex >= pages.length && pages.length > 0) {
      setPageIndex(pages.length - 1);
    }
  }, [pageIndex, pages.length]);

  function chooseLanguage(language: LanguageOption) {
    setDraftLanguage(language.code);
    setDraftLanguageLabel(language.label);
    setLanguageQuery(language.label);
  }

  function languageFromEnter(): LanguageOption | null {
    if (languages) {
      const byLabel = findExactLabelMatch(languages, languageQuery);
      if (byLabel) return byLabel;
    }

    const highlighted = matches[activeIndex] ?? null;
    if (highlighted) return highlighted;

    if (matches.length === 1) return matches[0];

    if (languages) {
      return findExactCodeMatch(languages, languageQuery);
    }

    return null;
  }

  function handleLanguageKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setLanguageQuery("");
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const language = languageFromEnter();
      if (language) chooseLanguage(language);
      return;
    }

    if (matches.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % matches.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + matches.length) % matches.length);
    }
  }

  function resetDraft() {
    setDraftTitle("");
    setDraftContent("");
    setLanguageQuery("");
    setFormError(null);
  }

  function startNewText() {
    resetDraft();
    setShowForm(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draftContent.trim();
    if (!content || !draftLanguage) return;

    if (content.length > MAX_TEXT_CHARS) {
      setFormError(
        `Text is too long (${content.length.toLocaleString()} characters). Maximum is ${MAX_TEXT_CHARS.toLocaleString()}.`,
      );
      return;
    }

    const saved: SavedText = {
      id: newId(),
      title: draftTitle.trim() || nextUntitledTitle(texts),
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
      content,
    };

    setTexts((current) => [...current, saved]);
    setActiveId(saved.id);
    setShowForm(false);
    resetDraft();
  }

  function removeActiveText() {
    if (!activeId) return;
    const remaining = texts.filter((text) => text.id !== activeId);
    setTexts(remaining);
    if (remaining.length === 0) {
      setActiveId(null);
      startNewText();
    } else {
      setActiveId(remaining[remaining.length - 1]!.id);
      setShowForm(false);
    }
  }

  async function handleWordClick(word: string) {
    if (!activeText) return;
    setLastClicked(word);
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const result = await runLookup(word, activeText.language);
    setLookup(result);
    setLookupLoading(false);
  }

  async function handleOpenLemma(word: string) {
    if (!activeText || !lookup) return;
    setLookupLoading(true);
    const result = await openLemmaLink(lookup, word, activeText.language);
    setLookup(result);
    setLookupLoading(false);
  }

  async function handleRetry() {
    if (!lastClicked || !activeText) return;
    await handleWordClick(lastClicked);
  }

  async function handleTryAlternative(word: string) {
    if (!activeText) return;
    const trimmed = word.trim();
    if (!trimmed) return;
    setTryAlternativeSeed(trimmed);
    setLookupLoading(true);
    const result = await runLookup(trimmed, activeText.language);
    // Keep the originally clicked word as surface (and for highlighting);
    // the alternative is what we actually resolved.
    setLookup({
      ...result,
      surface: lastClicked ?? result.surface,
    });
    setLookupLoading(false);
  }

  const selected = findByCode(draftLanguage);
  const reading = Boolean(activeText && !showForm);

  return (
    <div className="app">
      <header className="site-header">
        <h1 className="brand">Glossamer</h1>
        <div className="header-actions">
          <button type="button" className="btn btn--ghost" disabled>
            Log in
          </button>
        </div>
      </header>

      <div className="panels">
        <section className="panel panel--definition" aria-label="Definitions">
          <div className="panel__body">
            {choosingLanguage ? (
              <div className="language-panel">
                <p className="language-panel__selected">
                  Selected:{" "}
                  <strong>{selected?.label ?? draftLanguageLabel}</strong>
                  <span className="language-list__sep" aria-hidden="true">
                    |
                  </span>
                  <span className="language-list__code">{draftLanguage}</span>
                </p>
                <LanguageList
                  listId={languageListId}
                  matches={matches}
                  value={draftLanguage}
                  activeIndex={activeIndex}
                  loading={!languages && !loadError}
                  query={languageQuery}
                  onHover={setActiveIndex}
                  onChoose={chooseLanguage}
                />
                {loadError ? (
                  <p className="field__hint" role="alert">
                    {loadError}
                  </p>
                ) : null}
              </div>
            ) : (
              <DefinitionPanel
                languageCode={activeText?.language ?? ""}
                languageLabel={activeText?.languageLabel ?? ""}
                lookup={lookup}
                loading={lookupLoading}
                tryAlternativeSeed={tryAlternativeSeed}
                onOpenLemma={(word) => {
                  void handleOpenLemma(word);
                }}
                onRetry={() => {
                  void handleRetry();
                }}
                onTryAlternative={(word) => {
                  void handleTryAlternative(word);
                }}
              />
            )}
          </div>
          {reading && lookup?.status === "found" ? (
            <DefinitionAttribution />
          ) : null}
        </section>

        <section className="panel panel--reader" aria-label="Text">
          <div className="reader-toolbar">
            {texts.length > 0 ? (
              <>
                <label className="visually-hidden" htmlFor={textSwitcherId}>
                  Open text
                </label>
                <select
                  id={textSwitcherId}
                  className="reader-switcher"
                  // While composing a new text, leave the control unselected so
                  // choosing the only existing text still fires onChange.
                  value={showForm ? "" : (activeId ?? "")}
                  onChange={(event) => {
                    const id = event.target.value;
                    if (!id) return;
                    setActiveId(id);
                    setShowForm(false);
                  }}
                >
                  {showForm ? (
                    <option value="" disabled>
                      Back to a text…
                    </option>
                  ) : null}
                  {texts.map((text) => (
                    <option key={text.id} value={text.id}>
                      {text.title} ({text.languageLabel})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={startNewText}
                >
                  New text
                </button>
                {reading ? (
                  <button
                    type="button"
                    className="btn btn--quiet"
                    onClick={removeActiveText}
                  >
                    Remove text
                  </button>
                ) : null}
              </>
            ) : null}
            {reading && pages.length > 1 ? (
              <div className="reader-pager">
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={pageIndex <= 0}
                  onClick={() =>
                    setPageIndex((index) => Math.max(0, index - 1))
                  }
                >
                  Previous
                </button>
                <span className="reader-meta">
                  Page {pageIndex + 1} of {pages.length}
                </span>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={pageIndex >= pages.length - 1}
                  onClick={() =>
                    setPageIndex((index) =>
                      Math.min(pages.length - 1, index + 1),
                    )
                  }
                >
                  Next
                </button>
              </div>
            ) : null}
          </div>

          <div className="panel__body">
            {showForm ? (
              <form
                className="text-form"
                aria-labelledby={formTitleId}
                onSubmit={handleSubmit}
              >
                <h3 id={formTitleId} className="visually-hidden">
                  Add a text
                </h3>

                <div className="field">
                  <label htmlFor="text-title">Title</label>
                  <input
                    id="text-title"
                    name="title"
                    type="text"
                    autoComplete="off"
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    placeholder="Optional"
                  />
                </div>

                <div className="field">
                  <label htmlFor={languageFieldId}>Language</label>
                  <input type="hidden" name="language" value={draftLanguage} />
                  <input
                    id={languageFieldId}
                    type="search"
                    role="combobox"
                    aria-expanded={true}
                    aria-controls={languageListId}
                    aria-autocomplete="list"
                    aria-activedescendant={
                      matches[activeIndex]
                        ? `${languageListId}-option-${activeIndex}`
                        : undefined
                    }
                    aria-describedby="language-hint"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Search by name or code…"
                    value={languageQuery}
                    onChange={(event) => setLanguageQuery(event.target.value)}
                    onKeyDown={handleLanguageKeyDown}
                  />
                  <p className="field__hint" id="language-hint">
                    Type a name or code, then Enter to select, or click a result
                    in the other panel.
                  </p>
                </div>

                <div className="field">
                  <label htmlFor="text-content">Text</label>
                  <textarea
                    id="text-content"
                    name="content"
                    required
                    value={draftContent}
                    onChange={(event) => {
                      setDraftContent(event.target.value);
                      setFormError(null);
                    }}
                    aria-describedby="storage-hint"
                    placeholder="Paste a passage…"
                  />
                  <p className="field__hint" id="storage-hint">
                    Stored only in your browser — never sent to our servers.
                    (Not saved across reloads until guest mode.)
                  </p>
                  {formError ? (
                    <p className="field__hint" role="alert">
                      {formError}
                    </p>
                  ) : null}
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn--primary">
                    Open text
                  </button>
                  {activeText ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setShowForm(false);
                        setLanguageQuery("");
                        setFormError(null);
                      }}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </form>
            ) : activeText && currentPage ? (
              <ReaderPage
                content={currentPage.content}
                language={activeText.language}
                highlight={lastClicked}
                onWordClick={(word) => {
                  void handleWordClick(word);
                }}
              />
            ) : (
              <p className="field__hint">No text open yet.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
