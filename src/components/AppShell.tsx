"use client";

import {
  DefinitionAttribution,
  DefinitionPanel,
} from "@/components/DefinitionPanel";
import { LanguageList } from "@/components/LanguageList";
import { ReaderPage } from "@/components/ReaderPage";
import { MAX_TEXT_CHARS, MAX_TEXTS_MB } from "@/lib/config";
import { addContextIfNew, listContextsForLemma } from "@/lib/db/contexts";
import { exportGuestData, importGuestData } from "@/lib/db/exportImport";
import { addLookup, listLookupsForLanguage } from "@/lib/db/lookups";
import { deleteText, listTexts, saveText } from "@/lib/db/texts";
import type { LookupRow, TextRow } from "@/lib/db/types";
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
import { reopenHistoryLookup } from "@/lib/lookup/reopenHistory";
import {
  readPreferences,
  updatePreferences,
} from "@/lib/preferences";
import { requestPersistentStorage } from "@/lib/storagePersist";
import { contextSentenceForOffset } from "@/lib/text/contextSentence";
import { paginateText } from "@/lib/text/paginate";
import {
  FormEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";

function nextUntitledTitle(existing: TextRow[]): string {
  const UNTITLED_TITLE = /^Untitled text(?: (\d+))?$/;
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
  const importInputId = useId();
  const importInputRef = useRef<HTMLInputElement>(null);

  const initialPrefs = useMemo(() => readPreferences(), []);

  const [ready, setReady] = useState(false);
  const [texts, setTexts] = useState<TextRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftLanguage, setDraftLanguage] = useState(initialPrefs.language);
  const [draftLanguageLabel, setDraftLanguageLabel] = useState(
    initialPrefs.languageLabel ||
      (initialPrefs.language === ANY_LANGUAGE_CODE
        ? ANY_LANGUAGE_LABEL
        : initialPrefs.language),
  );
  const [draftContent, setDraftContent] = useState("");
  const [languageQuery, setLanguageQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);

  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lastClicked, setLastClicked] = useState<string | null>(null);
  const [lastSentence, setLastSentence] = useState("");
  const [tryAlternativeSeed, setTryAlternativeSeed] = useState<string | null>(
    null,
  );
  const [history, setHistory] = useState<LookupRow[]>([]);
  const [highlighting, setHighlighting] = useState(initialPrefs.highlighting);
  const [storageNote, setStorageNote] = useState<string | null>(null);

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
    let cancelled = false;
    async function load() {
      try {
        const rows = await listTexts();
        if (cancelled) return;
        setTexts(rows);
        if (rows.length > 0) {
          setActiveId(rows[rows.length - 1]!.id);
          setShowForm(false);
        }
      } catch {
        if (!cancelled) {
          setStorageNote(
            "Browser storage is unavailable — texts won’t persist across reloads.",
          );
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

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
    setLastSentence("");
    setTryAlternativeSeed(null);
  }, [activeId]);

  useEffect(() => {
    if (pageIndex >= pages.length && pages.length > 0) {
      setPageIndex(pages.length - 1);
    }
  }, [pageIndex, pages.length]);

  useEffect(() => {
    if (!activeText) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    async function loadHistory() {
      try {
        const rows = await listLookupsForLanguage(activeText!.language);
        if (!cancelled) setHistory(rows);
      } catch {
        if (!cancelled) setHistory([]);
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [activeText?.id, activeText?.language, lookup]);

  function chooseLanguage(language: LanguageOption) {
    setDraftLanguage(language.code);
    setDraftLanguageLabel(language.label);
    setLanguageQuery(language.label);
    updatePreferences({
      language: language.code,
      languageLabel: language.label,
    });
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

  async function refreshHistory(language: string) {
    try {
      setHistory(await listLookupsForLanguage(language));
    } catch {
      // ignore
    }
  }

  async function contextsForLemma(
    language: string,
    lemma: string | null,
  ): Promise<string[]> {
    if (!lemma) return [];
    try {
      const rows = await listContextsForLemma(language, lemma);
      return rows.map((row) => row.sentence);
    } catch {
      return [];
    }
  }

  async function recordLookup(input: {
    language: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: "found" | "not_found";
  }): Promise<string[]> {
    try {
      await addLookup(input);
      if (input.status === "found" && input.lemma) {
        await addContextIfNew({
          language: input.language,
          lemma: input.lemma,
          sentence: input.sentence,
        });
      }
      await requestPersistentStorage();
      await refreshHistory(input.language);
      return contextsForLemma(input.language, input.lemma);
    } catch {
      // Storage failure shouldn’t block the definition view.
      return [];
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draftContent.trim();
    if (!content || !draftLanguage) return;

    if (content.length > MAX_TEXT_CHARS) {
      setFormError(
        `Text is too long (${content.length.toLocaleString()} characters). Maximum is ${MAX_TEXT_CHARS.toLocaleString()}.`,
      );
      return;
    }

    const saved: TextRow = {
      id: crypto.randomUUID(),
      title: draftTitle.trim() || nextUntitledTitle(texts),
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
      content,
      created_at: Date.now(),
    };

    try {
      const result = await saveText(saved);
      if (!result.ok) {
        if (result.error.kind === "too_long") {
          setFormError(
            `Text is too long (${result.error.length.toLocaleString()} characters). Maximum is ${MAX_TEXT_CHARS.toLocaleString()}.`,
          );
        } else {
          setFormError(
            `Saved texts would exceed ${MAX_TEXTS_MB} MB. Remove a text and try again.`,
          );
        }
        return;
      }
    } catch {
      setFormError("Could not save the text in this browser.");
      return;
    }

    updatePreferences({
      language: draftLanguage,
      languageLabel: draftLanguageLabel,
    });

    setTexts((current) => [...current, saved]);
    setActiveId(saved.id);
    setShowForm(false);
    resetDraft();
  }

  async function removeActiveText() {
    if (!activeId) return;
    const id = activeId;
    try {
      await deleteText(id);
    } catch {
      // Still drop from UI if the row is already gone.
    }
    const remaining = texts.filter((text) => text.id !== id);
    setTexts(remaining);
    if (remaining.length === 0) {
      setActiveId(null);
      startNewText();
    } else {
      setActiveId(remaining[remaining.length - 1]!.id);
      setShowForm(false);
    }
  }

  async function handleWordClick(word: string, startInPage: number) {
    if (!activeText || !currentPage) return;
    const absolute = currentPage.start + startInPage;
    const sentence = contextSentenceForOffset(
      activeText.content,
      activeText.language,
      absolute,
      word.length,
    );

    setLastClicked(word);
    setLastSentence(sentence);
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const result = await runLookup(word, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: word,
      sentence,
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleOpenLemma(word: string) {
    if (!activeText || !lookup) return;
    setLookupLoading(true);
    const result = await openLemmaLink(lookup, word, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: lookup.surface,
      sentence: lastSentence,
      lemma: result.lemma,
      status: "found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleRetry() {
    if (!lastClicked || !activeText || !currentPage) return;
    // Retry without a precise offset — reuse last sentence if any.
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const result = await runLookup(lastClicked, activeText.language);
    setLookupLoading(false);
    if (result.status === "error") {
      setLookup(result);
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: lastClicked,
      sentence: lastSentence,
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({ ...result, contexts });
  }

  async function handleTryAlternative(word: string) {
    if (!activeText) return;
    const trimmed = word.trim();
    if (!trimmed) return;
    setTryAlternativeSeed(trimmed);
    setLookupLoading(true);
    const result = await runLookup(trimmed, activeText.language);
    setLookupLoading(false);

    if (result.status === "error") {
      setLookup({
        ...result,
        surface: lastClicked ?? result.surface,
      });
      return;
    }
    const contexts = await recordLookup({
      language: activeText.language,
      surface: trimmed,
      sentence: lastSentence,
      lemma: result.lemma,
      status: result.status === "found" ? "found" : "not_found",
    });
    setLookup({
      ...result,
      surface: lastClicked ?? result.surface,
      contexts,
    });
  }

  async function handleSelectHistory(row: LookupRow) {
    setLastClicked(row.surface);
    setLastSentence(row.sentence);
    setTryAlternativeSeed(null);
    setLookupLoading(true);
    const result = await reopenHistoryLookup(row);
    setLookup(result);
    setLookupLoading(false);
  }

  function toggleHighlighting() {
    const next = !highlighting;
    setHighlighting(next);
    updatePreferences({ highlighting: next });
  }

  async function handleExport() {
    try {
      const data = await exportGuestData();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `glossamer-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStorageNote(null);
    } catch {
      setStorageNote("Could not export data from this browser.");
    }
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const result = await importGuestData(parsed);
      if (!result.ok) {
        setStorageNote(result.error);
        return;
      }
      const rows = await listTexts();
      setTexts(rows);
      const prefs = readPreferences();
      setDraftLanguage(prefs.language);
      setDraftLanguageLabel(prefs.languageLabel || prefs.language);
      setHighlighting(prefs.highlighting);
      if (rows.length > 0) {
        setActiveId(rows[rows.length - 1]!.id);
        setShowForm(false);
      } else {
        setActiveId(null);
        setShowForm(true);
      }
      setLookup(null);
      setStorageNote(
        `Imported ${result.texts} texts, ${result.lookups} lookups, ${result.contexts} contexts.`,
      );
    } catch {
      setStorageNote("Could not read that import file.");
    }
  }

  const selected = findByCode(draftLanguage);
  const reading = Boolean(activeText && !showForm);

  if (!ready) {
    return (
      <div className="app">
        <header className="site-header">
          <h1 className="brand">Glossamer</h1>
        </header>
        <p className="field__hint" style={{ padding: "1.5rem" }}>
          Loading saved texts…
        </p>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="site-header">
        <h1 className="brand">Glossamer</h1>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              void handleExport();
            }}
          >
            Export
          </button>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => importInputRef.current?.click()}
          >
            Import
          </button>
          <input
            ref={importInputRef}
            id={importInputId}
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            onChange={(event) => {
              void handleImportFile(event);
            }}
          />
          <button type="button" className="btn btn--ghost" disabled>
            Log in
          </button>
        </div>
      </header>

      {storageNote ? (
        <p className="storage-banner" role="status">
          {storageNote}{" "}
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => setStorageNote(null)}
          >
            Dismiss
          </button>
        </p>
      ) : null}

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
                history={history}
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
                onSelectHistory={(row) => {
                  void handleSelectHistory(row);
                }}
                onBackToHistory={() => {
                  setLookup(null);
                  setTryAlternativeSeed(null);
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
                    onClick={() => {
                      void removeActiveText();
                    }}
                  >
                    Remove text
                  </button>
                ) : null}
                {reading ? (
                  <button
                    type="button"
                    className="btn btn--quiet"
                    aria-pressed={highlighting}
                    onClick={toggleHighlighting}
                  >
                    {highlighting ? "Highlight on" : "Highlight off"}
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
                onSubmit={(event) => {
                  void handleSubmit(event);
                }}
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
                    Browsers may clear storage after a period without visits
                    (Safari after about seven days). Use Export to keep a
                    backup.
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
                highlighting={highlighting}
                onWordClick={(word, startInPage) => {
                  void handleWordClick(word, startInPage);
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
