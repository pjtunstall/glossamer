"use client";

import { textDirection } from "@/lib/text/dir";
import { segmentWords } from "@/lib/text/words";
import { useMemo, type MouseEvent } from "react";

type ReaderPageProps = {
  content: string;
  language: string;
  highlight: string | null;
  onWordClick: (word: string) => void;
};

export function ReaderPage({
  content,
  language,
  highlight,
  onWordClick,
}: ReaderPageProps) {
  const tokens = useMemo(
    () => segmentWords(content, language),
    [content, language],
  );

  const highlightFolded = highlight?.toLocaleLowerCase() ?? null;

  function handleClick(event: MouseEvent<HTMLElement>) {
    const target = (event.target as HTMLElement).closest("[data-word]");
    if (!target) return;
    const word = target.getAttribute("data-word");
    if (word) onWordClick(word);
  }

  return (
    <div
      className="reader-page"
      lang={language}
      dir={textDirection(language)}
      onClick={handleClick}
    >
      {tokens.map((token, index) => {
        if (!token.isWord) {
          return (
            <span key={`${token.start}-${index}`} className="reader-nonword">
              {token.text}
            </span>
          );
        }

        const active =
          highlightFolded !== null &&
          token.text.toLocaleLowerCase() === highlightFolded;

        return (
          <button
            key={`${token.start}-${index}`}
            type="button"
            className={
              active ? "reader-word reader-word--active" : "reader-word"
            }
            data-word={token.text}
          >
            {token.text}
          </button>
        );
      })}
    </div>
  );
}
