import { charLength, indexAfterCodePoints } from "@/lib/charLength";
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

function isSpaceAt(text: string, index: number): boolean {
  const codePoint = text.codePointAt(index);
  if (codePoint === undefined) return false;
  return /\s/u.test(String.fromCodePoint(codePoint));
}

function previousIndex(text: string, index: number): number {
  if (index <= 0) return 0;
  const tail = text.charCodeAt(index - 1);
  if (tail >= 0xdc00 && tail <= 0xdfff && index >= 2) {
    const head = text.charCodeAt(index - 2);
    if (head >= 0xd800 && head <= 0xdbff) return index - 2;
  }
  return index - 1;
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
    while (cursor < to && isSpaceAt(text, cursor)) {
      cursor = indexAfterCodePoints(text, cursor, 1);
    }
    if (cursor >= to) break;

    let end = indexAfterCodePoints(text, cursor, Math.max(limit, 1));
    if (end > to) end = to;
    if (end < to) {
      let lastSpace = -1;
      let index = cursor;
      while (index < end) {
        if (isSpaceAt(text, index)) lastSpace = index;
        index = indexAfterCodePoints(text, index, 1);
      }
      if (lastSpace > cursor) end = lastSpace;
    }

    while (end > cursor && isSpaceAt(text, previousIndex(text, end))) {
      end = previousIndex(text, end);
    }
    if (end <= cursor) {
      end = indexAfterCodePoints(text, cursor, Math.max(limit, 1));
      if (end > to) end = to;
      if (end <= cursor) end = Math.min(to, indexAfterCodePoints(text, cursor, 1));
    }

    spans.push({ start: cursor, end });
    cursor = end;
  }

  return spans;
}

/**
 * Split text into pages of about `pageSize` code points, preferring sentence
 * boundaries. The next page starts where the previous one ended, so the
 * whitespace between sentences stays on one of the two pages. Offsets are
 * absolute into the full text. Sentences longer than `MAX_SENTENCE_CHARS`
 * code points are hard-split on whitespace, never inside a surrogate pair.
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
    const length = charLength(text.slice(sentence.start, sentence.end));
    if (length > MAX_SENTENCE_CHARS) {
      units.push(
        ...hardSplitSpans(text, sentence.start, sentence.end, pageSize),
      );
    } else {
      units.push(sentence);
    }
  }

  if (units.length === 0) {
    return [{ start: 0, end: text.length, content: text }];
  }

  const pages: Page[] = [];
  let pageStart = 0;
  let pageEnd = units[0]!.end;

  for (let index = 1; index < units.length; index += 1) {
    const unit = units[index]!;
    const projected = charLength(text.slice(pageStart, unit.end));
    const current = charLength(text.slice(pageStart, pageEnd));
    if (projected > pageSize && current > 0) {
      pages.push({
        start: pageStart,
        end: pageEnd,
        content: text.slice(pageStart, pageEnd),
      });
      pageStart = pageEnd;
      pageEnd = unit.end;
    } else {
      pageEnd = unit.end;
    }
  }

  pages.push({
    start: pageStart,
    end: text.length,
    content: text.slice(pageStart),
  });

  return pages;
}
