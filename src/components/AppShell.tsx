"use client";

import {
  FormEvent,
  useEffect,
  useId,
  useState,
  type KeyboardEvent,
} from "react";
import { LanguageList } from "@/components/LanguageList";
import {
  findExactCodeMatch,
  findExactLabelMatch,
} from "@/lib/languages/match";
import { useLanguages } from "@/lib/languages/useLanguages";
import type { LanguageOption } from "@/lib/languages/types";

type OpenText = {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

export function AppShell() {
  const formTitleId = useId();
  const languageFieldId = useId();
  const languageListId = useId();

  const [openText, setOpenText] = useState<OpenText | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftLanguage, setDraftLanguage] = useState("es");
  const [draftLanguageLabel, setDraftLanguageLabel] = useState("Spanish");
  const [draftContent, setDraftContent] = useState("");
  const [showForm, setShowForm] = useState(true);
  const [languageQuery, setLanguageQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const choosingLanguage = showForm || !openText;
  const { languages, matches, loadError, findByCode } =
    useLanguages(languageQuery);

  useEffect(() => {
    setActiveIndex(0);
  }, [languageQuery]);

  useEffect(() => {
    const selected = languages?.find(
      (language) => language.code === draftLanguage,
    );
    if (selected) setDraftLanguageLabel(selected.label);
  }, [draftLanguage, languages]);

  function chooseLanguage(language: LanguageOption) {
    setDraftLanguage(language.code);
    setDraftLanguageLabel(language.label);
    setLanguageQuery(language.label);
  }

  function languageFromEnter(): LanguageOption | null {
    // Full display name wins (e.g. "Old English", "Ōgami").
    if (languages) {
      const byLabel = findExactLabelMatch(languages, languageQuery);
      if (byLabel) return byLabel;
    }

    // Otherwise take the highlighted row — never let a short code like
    // Moçî's `old` steal Enter from a highlighted "Old English".
    const highlighted = matches[activeIndex] ?? null;
    if (highlighted) return highlighted;

    if (matches.length === 1) return matches[0];

    // Bare code only when nothing is highlighted (e.g. exact "ang").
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
      // Never submit the add-text form from the language field.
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
      setActiveIndex(
        (index) => (index - 1 + matches.length) % matches.length,
      );
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draftContent.trim();
    if (!content || !draftLanguage) return;

    setOpenText({
      title: draftTitle.trim() || "Untitled text",
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
      content,
    });
    setShowForm(false);
    setLanguageQuery("");
  }

  function startNewText() {
    setShowForm(true);
  }

  const selected = findByCode(draftLanguage);
  const languageInputValue = languageQuery;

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
                  <span className="language-list__code">
                    {draftLanguage}
                  </span>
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
              <div className="definition-empty">
                <p className="definition-empty__word">word</p>
                <p>
                  Click a word in the text to see its English Wiktionary
                  definition here.
                </p>
              </div>
            )}
          </div>
          <p className="attribution">
            From{" "}
            <a
              href="https://en.wiktionary.org/"
              target="_blank"
              rel="noreferrer"
            >
              Wiktionary
            </a>
            , CC BY-SA 4.0 (simplified)
          </p>
        </section>

        <section className="panel panel--reader" aria-label="Text">
          <div className="reader-toolbar">
            {openText && !showForm ? (
              <>
                <p className="reader-meta">
                  {openText.title}
                  <span aria-hidden="true"> · </span>
                  {openText.languageLabel}
                </p>
                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={startNewText}
                >
                  New text
                </button>
              </>
            ) : null}
          </div>

          <div className="panel__body">
            {choosingLanguage ? (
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
                    disabled={!languages && !loadError}
                    placeholder={
                      languages
                        ? "Search by name or code…"
                        : "Loading languages…"
                    }
                    value={languageInputValue}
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
                    onChange={(event) => setDraftContent(event.target.value)}
                    aria-describedby="storage-hint"
                    placeholder="Paste a passage…"
                  />
                  <p className="field__hint" id="storage-hint">
                    Stored only in your browser — never sent to our servers.
                  </p>
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn--primary">
                    Open text
                  </button>
                  {openText ? (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => {
                        setShowForm(false);
                        setLanguageQuery("");
                      }}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </form>
            ) : (
              <article lang={openText!.language}>
                <p className="reader-text">{openText!.content}</p>
              </article>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
