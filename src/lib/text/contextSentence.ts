import { CONTEXT_MAX } from "@/lib/config";
import { segmenterLocale } from "@/lib/languages/types";

type Span = { start: number; end: number };

function segmentSentences(text: string, language: string): Span[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const segmenter = new Intl.Segmenter(segmenterLocale(language), {
        granularity: "sentence",
      });
      const spans: Span[] = [];
      for (const { index, segment } of segmenter.segment(text)) {
        const trimmedStart = index + (segment.match(/^\s*/)?.[0].length ?? 0);
        const trimmedEnd =
          index + segment.length - (segment.match(/\s*$/)?.[0].length ?? 0);
        if (trimmedEnd > trimmedStart) {
          spans.push({ start: trimmedStart, end: trimmedEnd });
        }
      }
      if (spans.length > 0) return spans;
    } catch {
      // Fall through.
    }
  }
  return [{ start: 0, end: text.length }];
}

/**
 * Sentence containing `offset`, or a CONTEXT_MAX window around the word
 * cut at word boundaries when the sentence is missing or too long.
 */
export function contextSentenceForOffset(
  text: string,
  language: string,
  offset: number,
  wordLength: number,
): string {
  if (!text) return "";

  const wordStart = Math.max(0, Math.min(offset, text.length));
  const wordEnd = Math.max(
    wordStart,
    Math.min(wordStart + Math.max(wordLength, 1), text.length),
  );

  const sentences = segmentSentences(text, language);
  const containing =
    sentences.find((span) => wordStart >= span.start && wordStart < span.end) ??
    null;

  if (
    containing &&
    containing.end - containing.start <= CONTEXT_MAX
  ) {
    return text.slice(containing.start, containing.end).trim();
  }

  // Window centred on the word, trimmed to word boundaries.
  const half = Math.floor(CONTEXT_MAX / 2);
  let start = Math.max(0, wordStart - half);
  let end = Math.min(text.length, wordEnd + half);

  if (end - start > CONTEXT_MAX) {
    end = start + CONTEXT_MAX;
  }

  // Expand/shrink to nearest whitespace so we don't cut mid-word.
  if (start > 0) {
    const nextSpace = text.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < wordStart) start = nextSpace + 1;
  }
  if (end < text.length) {
    const prevSpace = text.lastIndexOf(" ", end);
    if (prevSpace > wordEnd) end = prevSpace;
  }

  return text.slice(start, end).trim();
}
