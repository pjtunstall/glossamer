"use client";

import { AnimatedEllipsis } from "@/components/AnimatedEllipsis";
import { isAnyLanguage } from "@/lib/languages/types";
import { isFormOfSense } from "@/lib/lookup/lemmas";
import type { LookupResult } from "@/lib/lookup/runLookup";
import type { LookupItem } from "@/lib/store/types";
import { foldForLanguage } from "@/lib/text/words";
import type {
  TrimmedEntry,
  TrimmedSense,
  TrimmedWordResponse,
} from "@/lib/wiktapi/types";
import {
  FormEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

type DefinitionPanelProps = {
  languageCode: string;
  languageLabel: string;
  lookup: LookupResult | null;
  loading: boolean;
  /** Word named in “Looking up …”, when a definition link is opening. */
  loadingLemma?: string | null;
  history: LookupItem[];
  /** Prefill for the not-found alternative form (last attempt, if any). */
  tryAlternativeSeed?: string | null;
  /** Header search: show the word lookup form over the current panel view. */
  showWordSearch?: boolean;
  onOpenLemma: (word: string) => void;
  onRetry: () => void;
  onTryAlternative: (word: string) => void;
  /** Lookup typed from the header search (not tied to a clicked word). */
  onWordSearch: (word: string) => void;
  onSelectHistory: (row: LookupItem) => void;
  onDeleteHistory: (row: LookupItem) => void;
  historyHasMore?: boolean;
  historyLoadingMore?: boolean;
  historyScrollKey?: number;
  onLoadMoreHistory?: () => void;
  onBackToHistory: () => void;
  /** Restore the definition view left when opening history, if any. */
  onBackToPrevious?: (() => void) | null;
  onCloseWordSearch?: () => void;
};

/** Tags that only repeat what the gloss / form_of links already say. */
const REDUNDANT_SENSE_TAGS = new Set(["form-of", "alt-of", "alternative"]);

/** Grammatical gender — shown once under the headword, not per sense. */
const GENDER_ORDER = ["feminine", "masculine", "neuter"] as const;
const GENDER_TAGS = new Set<string>(GENDER_ORDER);

function displaySenseTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  return tags.filter(
    (tag) => !REDUNDANT_SENSE_TAGS.has(tag) && !GENDER_TAGS.has(tag),
  );
}

/**
 * Genders for the headword line. Wiktextract puts a single gender on sense
 * tags (e.g. cyning → masculine) but multiple genders on the canonical form
 * (e.g. sæ → feminine, masculine, neuter).
 */
function entryGenders(entry: TrimmedEntry): string[] {
  const found = new Set<string>();
  for (const sense of entry.senses) {
    for (const tag of sense.tags ?? []) {
      if (GENDER_TAGS.has(tag)) found.add(tag);
    }
  }
  for (const form of entry.forms) {
    if (!form.tags?.includes("canonical")) continue;
    for (const tag of form.tags) {
      if (GENDER_TAGS.has(tag)) found.add(tag);
    }
  }
  return GENDER_ORDER.filter((gender) => found.has(gender));
}

/**
 * Lemma spelling(s) for this entry from Wiktextract `canonical` forms.
 * Distinct from the page title (`response.word`), which may omit macrons.
 */
function entryCanonicalForms(entry: TrimmedEntry): string[] {
  const forms: string[] = [];
  for (const form of entry.forms) {
    if (!form.tags?.includes("canonical")) continue;
    if (!forms.includes(form.form)) forms.push(form.form);
  }
  return forms;
}

/** Prefer canonical lemma spelling; fall back to the Wiktionary page title. */
function entryDisplayWord(entry: TrimmedEntry, pageWord: string): string {
  const canonicals = entryCanonicalForms(entry);
  if (canonicals.length === 0) return pageWord;
  if (canonicals.length === 1) return canonicals[0]!;
  return canonicals.join(" · ");
}

function entryHasDisplayContent(entry: TrimmedEntry): boolean {
  return (
    entry.senses.length > 0 ||
    entry.forms.length > 0 ||
    Boolean(entry.pos) ||
    entry.sounds.length > 0
  );
}

function senseLemmaWords(sense: TrimmedSense): string[] {
  return [...(sense.form_of ?? []), ...(sense.alt_of ?? [])].map(
    (ref) => ref.word,
  );
}

function isRelationalSense(sense: TrimmedSense): boolean {
  return (
    isFormOfSense(sense.tags) ||
    (sense.form_of?.length ?? 0) > 0 ||
    (sense.alt_of?.length ?? 0) > 0
  );
}

function SenseList({
  senses,
  pendingLemmas,
  language,
  onOpenLemma,
}: {
  senses: TrimmedSense[];
  pendingLemmas: string[];
  language: string;
  onOpenLemma: (word: string) => void;
}) {
  const shownPending = new Set(
    pendingLemmas.map((word) => foldForLanguage(word, language)),
  );

  if (senses.length === 0) return null;

  return (
    <ol className="def-senses">
      {senses.map((sense, index) => {
        const lemmas = senseLemmaWords(sense);
        const tags = displaySenseTags(sense.tags);
        // Form-of/alt-of glosses already spell out the grammar
        // ("genitive plural of …"); don't repeat it as tags.
        const showTags = tags.length > 0 && !isRelationalSense(sense);
        return (
          <li key={index} className="def-sense">
            {showTags ? (
              <p className="def-sense__tags">{tags.join(" · ")}</p>
            ) : null}
            {sense.glosses?.map((gloss) => (
              <p key={gloss} className="def-sense__gloss">
                {gloss}
              </p>
            ))}
            {lemmas.length > 0 ? (
              <p className="def-sense__lemmas">
                →{" "}
                {lemmas.map((word, lemmaIndex) => {
                  const openable = shownPending.has(foldForLanguage(word, language));
                  return (
                    <span key={`${word}-${lemmaIndex}`}>
                      {lemmaIndex > 0 ? ", " : null}
                      {openable ? (
                        <button
                          type="button"
                          className="def-lemma-link"
                          onClick={() => onOpenLemma(word)}
                        >
                          {word}
                        </button>
                      ) : (
                        <span>{word}</span>
                      )}
                    </span>
                  );
                })}
              </p>
            ) : null}
            {sense.examples && sense.examples.length > 0 ? (
              <details className="def-forms">
                <summary>Examples ({sense.examples.length})</summary>
                <div className="def-examples">
                  {sense.examples.map((example, exampleIndex) => (
                    <blockquote key={exampleIndex} className="def-example">
                      {example.text ? <p>{example.text}</p> : null}
                      {example.translation || example.english ? (
                        <p className="def-example__tr">
                          {example.translation ?? example.english}
                        </p>
                      ) : null}
                    </blockquote>
                  ))}
                </div>
              </details>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function EntryBody({
  entry,
  pendingLemmas,
  language,
  onOpenLemma,
}: {
  entry: TrimmedEntry;
  pendingLemmas: string[];
  language: string;
  onOpenLemma: (word: string) => void;
}) {
  const forms = entry.forms;
  const genders = entryGenders(entry);
  const meta = [entry.pos, ...genders].filter(Boolean).join(" · ");

  return (
    <div className="def-entry__body">
      {meta ? <p className="def-entry__pos">{meta}</p> : null}

      <SenseList
        senses={entry.senses}
        pendingLemmas={pendingLemmas}
        language={language}
        onOpenLemma={onOpenLemma}
      />

      {forms.length > 0 ? (
        <details className="def-forms">
          <summary>Forms ({forms.length})</summary>
          <ul>
            {forms.map((form, index) => (
              <li key={`${form.form}-${index}`}>
                <span className="def-forms__form">{form.form}</span>
                {form.tags && form.tags.length > 0 ? (
                  <span className="def-forms__tags">
                    {" "}
                    · {form.tags.join(", ")}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function EntryBlock({
  response,
  pendingLemmas,
  language,
  onOpenLemma,
  chainEnd = false,
}: {
  response: TrimmedWordResponse;
  pendingLemmas: string[];
  language: string;
  onOpenLemma: (word: string) => void;
  /** Last page of a multi-page chain. The column scrolls this page to the top. */
  chainEnd?: boolean;
}) {
  const visibleEntries = response.entries.filter(entryHasDisplayContent);

  if (visibleEntries.length === 0) {
    return null;
  }

  return (
    <article
      className="def-entry"
      lang="en"
      {...(chainEnd ? { "data-chain-end": "" } : {})}
    >
      {visibleEntries.map((entry, entryIndex) => {
        const displayWord = entryDisplayWord(entry, response.word);
        const uniqueIpa = [
          ...new Set(
            entry.sounds
              .map((sound) => sound.ipa)
              .filter((value): value is string => Boolean(value)),
          ),
        ];
        return (
          <div
            key={`${displayWord}-${entryIndex}`}
            className="def-entry__section"
          >
            <header className="def-entry__header">
              <h3 className="def-entry__word">
                {isAnyLanguage(language) && entry.lang ? (
                  <span className="def-entry__lang">{entry.lang}</span>
                ) : null}
                {displayWord}
              </h3>
              {uniqueIpa.length > 0 ? (
                <p className="def-entry__ipa">{uniqueIpa.join(" · ")}</p>
              ) : null}
            </header>
            <EntryBody
              entry={entry}
              pendingLemmas={pendingLemmas}
              language={language}
              onOpenLemma={onOpenLemma}
            />
          </div>
        );
      })}
    </article>
  );
}

function WordSearchForm({
  seed,
  label,
  hint,
  autoFocus = false,
  onSearch,
}: {
  seed: string;
  label: string;
  hint: string;
  autoFocus?: boolean;
  onSearch: (word: string) => void;
}) {
  const fieldId = useId();
  const [draft, setDraft] = useState(seed);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim();
    if (!next) return;
    onSearch(next);
  }

  return (
    <form className="definition-try" onSubmit={handleSubmit}>
      <div className="field">
        <label htmlFor={fieldId}>{label}</label>
        <input
          id={fieldId}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <p className="field__hint">{hint}</p>
      </div>
      <button
        type="submit"
        className="btn btn--primary"
        disabled={!draft.trim()}
      >
        Look up
      </button>
    </form>
  );
}

const ALTERNATIVE_FORM_HINT =
  "Sometimes it helps to try a different spelling or something closer to the base/dictionary/canonical form of a word.";

const WORD_SEARCH_HINT =
  "Type a word to look up in English Wiktionary. A different spelling or a form closer to the dictionary headword can help.";

function TrashIcon() {
  return (
    <svg
      className="history-list__trash-icon"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        d="M5.5 1.5A.5.5 0 0 1 6 1h4a.5.5 0 0 1 .5.5V2h3a.5.5 0 0 1 0 1H13v10.5A1.5 1.5 0 0 1 11.5 15h-7A1.5 1.5 0 0 1 3 13.5V3H2a.5.5 0 0 1 0-1h3V1.5ZM4 3v10.5a.5.5 0 0 0 .5.5h7a.5.5 0 0 0 .5-.5V3H4Zm2.5 2a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0v-6a.5.5 0 0 1 .5-.5Zm3 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0v-6a.5.5 0 0 1 .5-.5Z"
      />
    </svg>
  );
}

function HistoryList({
  history,
  hasMore = false,
  loadingMore = false,
  scrollKey = 0,
  onLoadMore,
  onSelectHistory,
  onDeleteHistory,
  onBackToPrevious,
}: {
  history: LookupItem[];
  hasMore?: boolean;
  loadingMore?: boolean;
  scrollKey?: number;
  onLoadMore?: () => void;
  onSelectHistory: (row: LookupItem) => void;
  onDeleteHistory: (row: LookupItem) => void;
  onBackToPrevious?: (() => void) | null;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const sentinelRef = useRef<HTMLLIElement>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  const seenScrollKey = useRef(scrollKey);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    if (seenScrollKey.current === scrollKey) return;
    seenScrollKey.current = scrollKey;
    const list = listRef.current;
    const root = list?.closest(".panel__body");
    if (root instanceof HTMLElement) root.scrollTop = 0;
  }, [scrollKey]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || loadingMore) return;
    const root = sentinel.closest(".panel__body");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreRef.current?.();
        }
      },
      {
        root: root instanceof Element ? root : null,
        rootMargin: "160px",
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, history.length]);
  const previousControl = onBackToPrevious ? (
    <div className="definition-toolbar">
      <button
        type="button"
        className="btn btn--quiet"
        onClick={onBackToPrevious}
      >
        ← Previous
      </button>
    </div>
  ) : null;

  if (history.length === 0) {
    return (
      <div className="history-panel">
        {previousControl}
        <div className="definition-empty">
          <p className="definition-empty__word">word</p>
          <p>
            Click a word in the text to see its English Wiktionary definition
            here. Lookups for this language will appear in a history list.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="history-panel">
      {previousControl}
      <ul className="history-list" ref={listRef}>
        {history.map((row) => {
          const dimmed = row.status === "not_found";
          const label = row.lemma
            ? `${row.surface} → ${row.lemma}`
            : row.surface;
          return (
            <li key={row.id} className="history-list__row">
              <button
                type="button"
                className={
                  dimmed
                    ? "history-list__item history-list__item--miss"
                    : "history-list__item"
                }
                onClick={() => onSelectHistory(row)}
              >
                <span className="history-list__surface">{row.surface}</span>
                {dimmed ? (
                  <span className="history-list__note"> (not found)</span>
                ) : row.lemma ? (
                  <>
                    <span aria-hidden="true"> → </span>
                    <span className="history-list__lemma">{row.lemma}</span>
                  </>
                ) : null}
              </button>
              <button
                type="button"
                className="history-list__delete"
                aria-label={`Delete ${label} from history`}
                onClick={() => onDeleteHistory(row)}
              >
                <TrashIcon />
              </button>
            </li>
          );
        })}
        {hasMore ? (
          <li ref={sentinelRef} className="history-list__more">
            {loadingMore ? (
              <p className="wait-note" role="status">
                <AnimatedEllipsis text="Loading more…" />
              </p>
            ) : null}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** Sticky History / Back bar. Its height is the head band’s position. */
function StickyDefinitionToolbar({ children }: { children: React.ReactNode }) {
  const barRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const root = bar?.closest(".panel__body");
    if (!(bar instanceof HTMLElement) || !(root instanceof HTMLElement)) return;

    const apply = () => {
      const height = bar.getBoundingClientRect().height;
      root.style.setProperty("--fade-band--head-position", `${height}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--fade-band--head-position");
    };
  }, []);

  return (
    <div className="definition-toolbar" ref={barRef}>
      {children}
    </div>
  );
}

export function DefinitionPanel({
  languageCode,
  languageLabel,
  lookup,
  loading,
  loadingLemma = null,
  history,
  tryAlternativeSeed,
  showWordSearch = false,
  onOpenLemma,
  onRetry,
  onTryAlternative,
  onWordSearch,
  onSelectHistory,
  onDeleteHistory,
  historyHasMore = false,
  historyLoadingMore = false,
  historyScrollKey = 0,
  onLoadMoreHistory,
  onBackToHistory,
  onBackToPrevious,
  onCloseWordSearch,
}: DefinitionPanelProps) {
  const stackRef = useRef<HTMLDivElement>(null);
  const chainKey =
    lookup?.status === "found"
      ? lookup.opened.map((page) => page.word).join("\0")
      : "";

  // The last page is appended after every earlier page. On a long Any
  // lookup that page would otherwise sit below the fold, and the column
  // would still open on the same senses as before the click.
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!stack) return;
    const root = stack.closest(".panel__body");
    if (!(root instanceof HTMLElement)) return;
    const target = stack.querySelector<HTMLElement>("[data-chain-end]");
    if (!target) {
      stack.style.paddingBlockEnd = "";
      return;
    }
    stack.style.paddingBlockEnd = "";
    const toolbar = stack.querySelector<HTMLElement>(".definition-toolbar");
    const toolbarHeight = toolbar?.offsetHeight ?? 0;
    const gap = 8;
    const shortfall =
      root.clientHeight -
      toolbarHeight -
      gap -
      target.getBoundingClientRect().height;
    if (shortfall > 0) stack.style.paddingBlockEnd = `${shortfall}px`;
    const align =
      root.scrollTop +
      target.getBoundingClientRect().top -
      root.getBoundingClientRect().top;
    root.scrollTop = Math.max(0, align - toolbarHeight - gap);
  }, [chainKey]);

  if (loading) {
    return (
      <div className="definition-empty">
        <p className="wait-note" role="status">
          <AnimatedEllipsis
            text={
              loadingLemma ? `Looking up ${loadingLemma}…` : "Looking up…"
            }
          />
        </p>
      </div>
    );
  }

  if (showWordSearch) {
    return (
      <div className="definition-stack">
        <StickyDefinitionToolbar>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={onCloseWordSearch}
          >
            ← Back
          </button>
        </StickyDefinitionToolbar>
        <div className="definition-empty">
          <p className="definition-empty__word">word</p>
          <WordSearchForm
            key={tryAlternativeSeed ?? ""}
            seed={tryAlternativeSeed ?? ""}
            label="Look up a word"
            hint={WORD_SEARCH_HINT}
            autoFocus
            onSearch={onWordSearch}
          />
        </div>
      </div>
    );
  }

  if (!lookup) {
    return (
      <HistoryList
        history={history}
        hasMore={historyHasMore}
        loadingMore={historyLoadingMore}
        scrollKey={historyScrollKey}
        onLoadMore={onLoadMoreHistory}
        onSelectHistory={onSelectHistory}
        onDeleteHistory={onDeleteHistory}
        onBackToPrevious={onBackToPrevious}
      />
    );
  }

  if (lookup.status === "error") {
    return (
      <div className="definition-empty">
        <p className="definition-empty__word">{lookup.surface}</p>
        <p role="alert">{lookup.errorMessage ?? "Lookup failed."}</p>
        <button type="button" className="btn btn--ghost" onClick={onRetry}>
          Try again
        </button>
        <button type="button" className="btn btn--quiet" onClick={onBackToHistory}>
          ← History
        </button>
      </div>
    );
  }

  if (lookup.status === "not_found") {
    return (
      <div className="definition-stack">
        <StickyDefinitionToolbar>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={onBackToHistory}
          >
            ← History
          </button>
        </StickyDefinitionToolbar>
        <div className="definition-empty">
          <p className="definition-empty__word">{lookup.surface}</p>
          <p>
            {isAnyLanguage(languageCode)
              ? "No entry found for this word in any language."
              : `No entry found for this word in ${languageLabel}.`}
          </p>
          <WordSearchForm
            key={tryAlternativeSeed ?? lookup.surface}
            seed={tryAlternativeSeed ?? lookup.surface}
            label="Try another form?"
            hint={ALTERNATIVE_FORM_HINT}
            onSearch={onTryAlternative}
          />
        </div>
      </div>
    );
  }

  const last = lookup.opened[lookup.opened.length - 1];
  const pendingForLast = lookup.pendingLemmas;
  const contexts = lookup.contexts ?? [];

  return (
    <div className="definition-stack" ref={stackRef}>
      <StickyDefinitionToolbar>
        <button type="button" className="btn btn--quiet" onClick={onBackToHistory}>
          ← History
        </button>
      </StickyDefinitionToolbar>
      <p className="definition-surface">
        Clicked: <strong>{lookup.surface}</strong>
        {lookup.lemma ? (
          <>
            <span aria-hidden="true"> → </span>
            <strong>{lookup.lemma}</strong>
          </>
        ) : null}
      </p>
      {lookup.linkError ? <p role="alert">{lookup.linkError}</p> : null}
      {lookup.opened.map((response, index) => (
        <EntryBlock
          key={`${response.word}-${index}`}
          response={response}
          pendingLemmas={index === lookup.opened.length - 1 ? pendingForLast : []}
          language={languageCode}
          onOpenLemma={onOpenLemma}
          chainEnd={index === lookup.opened.length - 1 && lookup.opened.length > 1}
        />
      ))}
      {last && pendingForLast.length > 1 ? (
        <p className="field__hint">
          This form points to several lemmas — open the ones you want above.
        </p>
      ) : null}
      {contexts.length > 0 ? (
        <section className="def-contexts" aria-label="Context sentences">
          <h3 className="def-contexts__title">Contexts</h3>
          <ul>
            {contexts.map((sentence, index) => (
              <li key={`${sentence}-${index}`}>{sentence}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function DefinitionAttribution() {
  return (
    <p className="attribution">
      All definitions from{" "}
      <a href="https://en.wiktionary.org/" target="_blank" rel="noreferrer">
        Wiktionary
      </a>
      ,{" "}
      <a
        href="https://creativecommons.org/licenses/by-sa/4.0/"
        target="_blank"
        rel="noreferrer"
      >
        CC BY-SA 4.0
      </a>
    </p>
  );
}
