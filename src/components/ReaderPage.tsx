"use client";

import { textDirection } from "@/lib/text/dir";
import { textScript } from "@/lib/text/script";
import { foldForLanguage, segmentWords } from "@/lib/text/words";
import { useMemo, type MouseEvent } from "react";

type ReaderPageProps = {
  content: string;
  language: string;
  highlight: string | null;
  highlighting: boolean;
  onWordClick: (word: string, startInPage: number) => void;
};

export function ReaderPage({
  content,
  language,
  highlight,
  highlighting,
  onWordClick,
}: ReaderPageProps) {
  const tokens = useMemo(
    () => segmentWords(content, language),
    [content, language],
  );

  const highlightFolded =
    highlighting && highlight ? foldForLanguage(highlight, language) : null;

  function handleClick(event: MouseEvent<HTMLElement>) {
    const target = (event.target as HTMLElement).closest("[data-word]");
    if (!target) return;
    const word = target.getAttribute("data-word");
    const startAttr = target.getAttribute("data-start");
    if (!word || startAttr === null) return;
    const startInPage = Number(startAttr);
    if (!Number.isFinite(startInPage)) return;
    onWordClick(word, startInPage);
  }

  return (
    <div
      className="reader-page"
      lang={language}
      dir={textDirection(language)}
      data-script={textScript(language)}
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
          foldForLanguage(token.text, language) === highlightFolded;

        return (
          <button
            key={`${token.start}-${index}`}
            type="button"
            className={
              active ? "reader-word reader-word--active" : "reader-word"
            }
            data-word={token.text}
            data-start={token.start}
          >
            {token.text}
          </button>
        );
      })}
    </div>
  );
}
