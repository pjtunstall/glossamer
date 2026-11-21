import { PAGE_SIZE } from "@/lib/config";
import { segmenterLocale } from "@/lib/languages/types";

export type Page = {
  /** Inclusive start index into the full text. */
  start: number;
  /** Exclusive end index into the full text. */
  end: number;
  content: string;
};

type Span = {
  start: number;
  end: number;
};

/**
 * If a single "sentence" is longer than this, treat boundaries as missing
 * and hard-split on word boundaries instead.
 */
export const MAX_SENTENCE_CHARS = PAGE_SIZE;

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
      // Unsupported locale or runtime — fall through.
    }
  }

  return hardSplitSpans(text, 0, text.length, MAX_SENTENCE_CHARS);
}

function hardSplitSpans(
  text: string,
  from: number,
  to: number,
  limit: number,
): Span[] {
  const spans: Span[] = [];
  let cursor = from;

  while (cursor < to) {
    while (cursor < to && /\s/.test(text[cursor]!)) cursor += 1;
    if (cursor >= to) break;

    let end = Math.min(cursor + limit, to);
    if (end < to) {
      const slice = text.slice(cursor, end);
      const lastSpace = slice.search(/\s\S*$/);
      if (lastSpace > 0) {
        end = cursor + lastSpace;
      }
    }

    while (end > cursor && /\s/.test(text[end - 1]!)) end -= 1;
    if (end <= cursor) {
      end = Math.min(cursor + limit, to);
    }

    spans.push({ start: cursor, end });
    cursor = end;
  }

  return spans;
}

/**
 * Split text into pages of about `pageSize` characters, preferring sentence
 * boundaries. Sentences longer than `MAX_SENTENCE_CHARS` are hard-split on
 * word boundaries (likely a Segmenter failure or missing punctuation).
 */
export function paginateText(
  text: string,
  language: string,
  pageSize: number = PAGE_SIZE,
): Page[] {
  if (!text) return [];

  const rawSentences = segmentSentences(text, language);
  const units: Span[] = [];

  for (const sentence of rawSentences) {
    const length = sentence.end - sentence.start;
    if (length > MAX_SENTENCE_CHARS) {
      units.push(
        ...hardSplitSpans(text, sentence.start, sentence.end, pageSize),
      );
    } else {
      units.push(sentence);
    }
  }

  if (units.length === 0) return [];

  const pages: Page[] = [];
  let pageStart = units[0]!.start;
  let pageEnd = units[0]!.end;

  for (let index = 1; index < units.length; index += 1) {
    const unit = units[index]!;
    const projected = unit.end - pageStart;
    if (projected > pageSize && pageEnd > pageStart) {
      pages.push({
        start: pageStart,
        end: pageEnd,
        content: text.slice(pageStart, pageEnd),
      });
      pageStart = unit.start;
      pageEnd = unit.end;
    } else {
      pageEnd = unit.end;
    }
  }

  pages.push({
    start: pageStart,
    end: pageEnd,
    content: text.slice(pageStart, pageEnd),
  });

  return pages;
}
