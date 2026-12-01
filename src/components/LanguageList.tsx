"use client";

import { AnimatedEllipsis } from "@/components/AnimatedEllipsis";
import type { LanguageOption } from "@/lib/languages/types";

type LanguageListProps = {
  listId: string;
  matches: LanguageOption[];
  value: string;
  activeIndex: number;
  loading: boolean;
  query: string;
  onHover: (index: number) => void;
  onChoose: (language: LanguageOption) => void;
};

export function LanguageList({
  listId,
  matches,
  value,
  activeIndex,
  loading,
  query,
  onHover,
  onChoose,
}: LanguageListProps) {
  if (loading && matches.length === 0) {
    return (
      <p className="language-list__status wait-note">
        <AnimatedEllipsis text="Loading languages…" />
      </p>
    );
  }

  if (matches.length === 0) {
    return (
      <p className="language-list__status">
        {query.trim()
          ? "No matching languages."
          : "Type a language name or code to search."}
      </p>
    );
  }

  return (
    <>
      <ul
        id={listId}
        className="language-list"
        role="listbox"
        aria-label="Languages"
      >
        {matches.map((language, index) => {
          const selected = language.code === value;
          const active = index === activeIndex;
          return (
            <li key={language.code} role="presentation">
              <button
                type="button"
                id={`${listId}-option-${index}`}
                role="option"
                aria-selected={selected}
                className={
                  active
                    ? "language-list__option language-list__option--active"
                    : "language-list__option"
                }
                onMouseEnter={() => onHover(index)}
                onClick={() => onChoose(language)}
              >
                <span className="language-list__label">{language.label}</span>
                <span className="language-list__meta">
                  <span className="language-list__sep" aria-hidden="true">
                    |
                  </span>
                  <span className="language-list__code">{language.code}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {loading ? (
        <p className="language-list__status wait-note">
          <AnimatedEllipsis text="Loading languages…" />
        </p>
      ) : null}
    </>
  );
}
