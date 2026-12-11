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

/** Remove diacritics (e.g. length macrons: wǣron → wæron). */
export function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
}

export function lookupStripsDiacritics(lang: string): boolean {
  return STRIP_DIACRITICS_LANGS.has(lang);
}

/** Wiktapi OE headwords use þ; rewrite ð and Ð to thorn for the request. */
function replaceEthWithThorn(value: string): string {
  return value.replaceAll("ð", "þ").replaceAll("Ð", "Þ");
}

/**
 * Candidate headwords for a Wiktapi lookup.
 * The given spelling is first, then that spelling lowercased. For every
 * language except Latin and Old English, the same forms with diacritics
 * removed come after those, and only a form that is not already listed.
 * Latin and Old English are indexed without length marks, so a request
 * that still has those marks misses. Those two languages are queried only
 * after diacritics are removed. Old English headwords are indexed with
 * thorn, so ð and Ð are rewritten to þ and Þ on the forms returned here.
 */
export function normaliseHeadwords(surface: string, lang: string): string[] {
  const exact = surface.normalize("NFC");
  const stripsFirst = lookupStripsDiacritics(lang);
  let spelled = stripsFirst ? stripDiacritics(exact) : exact;
  let lower = foldForLanguage(spelled, lang);
  if (lang === LOOKUP_ETH_TO_THORN_LANG) {
    spelled = replaceEthWithThorn(spelled);
    lower = replaceEthWithThorn(lower);
  }
  const candidates: string[] = [];
  const push = (candidate: string) => {
    if (!candidates.includes(candidate)) candidates.push(candidate);
  };

  push(spelled);
  push(lower);
  if (!stripsFirst) {
    push(stripDiacritics(spelled));
    push(stripDiacritics(lower));
  }

  return candidates;
}

