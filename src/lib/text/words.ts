import {
  LOOKUP_ETH_TO_THORN_LANG,
  LOOKUP_STRIP_DIACRITICS_LANGS,
} from "@/lib/config";
import { segmenterLocale } from "@/lib/languages/types";

export type TextToken = {
  text: string;
  start: number;
  end: number;
  isWord: boolean;
};

/**
 * Tokenise a page for rendering. Word-like segments become clickable;
 * everything else (spaces, punctuation) is plain text.
 */
export function segmentWords(text: string, language: string): TextToken[] {
  if (!text) return [];

  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    try {
      const segmenter = new Intl.Segmenter(segmenterLocale(language), {
        granularity: "word",
      });
      const tokens: TextToken[] = [];
      for (const { index, segment, isWordLike } of segmenter.segment(text)) {
        tokens.push({
          text: segment,
          start: index,
          end: index + segment.length,
          isWord: Boolean(isWordLike),
        });
      }
      if (tokens.length > 0) return tokens;
    } catch {
      // Fall through.
    }
  }

  // Fallback: split on runs of letters/marks vs everything else.
  const tokens: TextToken[] = [];
  const pattern = /(\p{L}[\p{L}\p{M}\p{N}']*|\P{L}+)/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const chunk = match[0]!;
    tokens.push({
      text: chunk,
      start: match.index,
      end: match.index + chunk.length,
      isWord: /^\p{L}/u.test(chunk),
    });
  }
  return tokens;
}

const STRIP_DIACRITICS_LANGS = new Set<string>(LOOKUP_STRIP_DIACRITICS_LANGS);

/** Case fold for the text language. Any uses the root locale, not the browser's. */
export function foldForLanguage(value: string, language: string): string {
  return value.toLocaleLowerCase(segmenterLocale(language));
}

/** Remove combining marks (e.g. length macrons: wǣron → wæron). */
export function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
}

export function lookupStripsDiacritics(lang: string): boolean {
  return STRIP_DIACRITICS_LANGS.has(lang);
}

/** Wiktapi OE headwords use þ; rewrite eth after lowercasing for the request. */
function replaceEthWithThorn(value: string): string {
  return value.replaceAll("ð", "þ");
}

/**
 * Candidate headwords for a Wiktapi lookup, most faithful first.
 * For languages in LOOKUP_STRIP_DIACRITICS_LANGS, also try forms with
 * diacritics removed (Wiktapi indexes those without length marks).
 * For Old English, also try lowercase forms with eth rewritten to thorn.
 */
export function normaliseHeadwords(surface: string, lang: string): string[] {
  const exact = surface.normalize("NFC");
  const lower = foldForLanguage(exact, lang);
  const candidates: string[] = [];
  for (const candidate of [exact, lower]) {
    if (!candidates.includes(candidate)) candidates.push(candidate);
  }

  if (lookupStripsDiacritics(lang)) {
    for (const candidate of [stripDiacritics(exact), stripDiacritics(lower)]) {
      if (!candidates.includes(candidate)) candidates.push(candidate);
    }
  }

  if (lang === LOOKUP_ETH_TO_THORN_LANG) {
    for (const base of [lower, stripDiacritics(lower)]) {
      const thorn = replaceEthWithThorn(base);
      if (!candidates.includes(thorn)) candidates.push(thorn);
    }
  }

  return candidates;
}

