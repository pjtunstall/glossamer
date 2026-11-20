"use client";

import { FormEvent, useId, useState } from "react";
import { LANGUAGES, type LanguageCode } from "@/lib/languages";

type OpenText = {
  title: string;
  language: LanguageCode;
  content: string;
};

function languageName(code: LanguageCode): string {
  return LANGUAGES.find((language) => language.code === code)?.name ?? code;
}

export function AppShell() {
  const formTitleId = useId();
  const [openText, setOpenText] = useState<OpenText | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftLanguage, setDraftLanguage] = useState<LanguageCode>("es");
  const [draftContent, setDraftContent] = useState("");
  const [showForm, setShowForm] = useState(true);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draftContent.trim();
    if (!content) return;

    setOpenText({
      title: draftTitle.trim() || "Untitled text",
      language: draftLanguage,
      content,
    });
    setShowForm(false);
  }

  function startNewText() {
    setShowForm(true);
  }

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
        <section className="panel panel--definition" aria-labelledby="definition-heading">
          <h2 id="definition-heading" className="panel__title">
            Definition
          </h2>
          <div className="panel__body">
            <div className="definition-empty">
              <p className="definition-empty__word">word</p>
              <p>
                Click a word in the text to see its English Wiktionary definition here.
              </p>
            </div>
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

        <section className="panel panel--reader" aria-labelledby="reader-heading">
          <h2 id="reader-heading" className="panel__title">
            Reader
          </h2>

          <div className="reader-toolbar">
            {openText && !showForm ? (
              <>
                <p className="reader-meta">
                  {openText.title}
                  <span aria-hidden="true"> · </span>
                  {languageName(openText.language)}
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
            {showForm || !openText ? (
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
                  <label htmlFor="text-language">Language</label>
                  <select
                    id="text-language"
                    name="language"
                    required
                    value={draftLanguage}
                    onChange={(event) =>
                      setDraftLanguage(event.target.value as LanguageCode)
                    }
                  >
                    {LANGUAGES.map((language) => (
                      <option key={language.code} value={language.code}>
                        {language.name}
                      </option>
                    ))}
                  </select>
                  <p className="field__hint" id="language-hint">
                    Stub list for now; later this comes from Wiktapi.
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
                      onClick={() => setShowForm(false)}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </form>
            ) : (
              <article lang={openText.language}>
                <p className="reader-text">{openText.content}</p>
              </article>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
