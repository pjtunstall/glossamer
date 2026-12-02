import {
  CONTEXT_MAX,
  MAX_EDITION_CHARS,
  MAX_ID_CHARS,
  MAX_LANGUAGE_CHARS,
  MAX_LANGUAGE_LABEL_CHARS,
  MAX_LEMMA_CHARS,
  MAX_LOOKUP_SENTENCE_CHARS,
  MAX_SURFACE_CHARS,
  MAX_TEXT_CHARS,
  MAX_TEXTS_BYTES,
  MAX_TITLE_CHARS,
} from "@/lib/config";
import { charLength, truncateChars, utf8ByteLength } from "@/lib/charLength";
import {
  type LimitFailure,
  invalidContextMessage,
  invalidIdMessage,
  invalidLookupMessage,
  invalidTextMessage,
  textTooLongMessage,
  textsQuotaMessage,
} from "@/lib/limitMessages";

/**
 * UTF-8 byte size matching the Postgres quota trigger:
 * sum of `octet_length(...)` across the four text fields.
 */
export function estimateTextBytes(parts: {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
}): number {
  return (
    utf8ByteLength(parts.title) +
    utf8ByteLength(parts.language) +
    utf8ByteLength(parts.languageLabel) +
    utf8ByteLength(parts.content)
  );
}

export function clampTitle(title: string): string {
  return truncateChars(title, MAX_TITLE_CHARS);
}

export function clampLanguage(language: string): string {
  return truncateChars(language, MAX_LANGUAGE_CHARS);
}

export function clampLanguageLabel(label: string): string {
  return truncateChars(label, MAX_LANGUAGE_LABEL_CHARS);
}

export function clampEdition(edition: string): string {
  return truncateChars(edition, MAX_EDITION_CHARS);
}

export function clampSurface(surface: string): string {
  return truncateChars(surface, MAX_SURFACE_CHARS);
}

export function clampLemma(lemma: string): string {
  return truncateChars(lemma, MAX_LEMMA_CHARS);
}

export function clampContextSentence(sentence: string): string {
  return truncateChars(sentence.trim(), CONTEXT_MAX);
}

export function clampLookupSentence(sentence: string): string {
  return truncateChars(sentence, MAX_LOOKUP_SENTENCE_CHARS);
}

/** ASCII, so JavaScript sort order matches Postgres `COLLATE "C"`. */
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export function isValidId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    ID_PATTERN.test(id) &&
    charLength(id) <= MAX_ID_CHARS
  );
}

export function contentTooLong(content: string): LimitFailure | null {
  const length = charLength(content);
  if (length > MAX_TEXT_CHARS) {
    return {
      code: "text_too_long",
      message: textTooLongMessage(length),
    };
  }
  return null;
}

export function quotaWouldExceed(wouldBytes: number): LimitFailure | null {
  if (wouldBytes > MAX_TEXTS_BYTES) {
    return { code: "texts_quota", message: textsQuotaMessage() };
  }
  return null;
}

/** Normalize + validate a text row destined for local or remote storage. */
export function normalizeTextFields(input: {
  id: unknown;
  title: unknown;
  language: unknown;
  languageLabel?: unknown;
  content: unknown;
}):
  | {
      ok: true;
      value: {
        id: string;
        title: string;
        language: string;
        languageLabel: string;
        content: string;
      };
    }
  | { ok: false; error: LimitFailure } {
  if (!isValidId(input.id)) {
    return { ok: false, error: { code: "invalid_id", message: invalidIdMessage() } };
  }
  if (typeof input.content !== "string") {
    return {
      ok: false,
      error: { code: "invalid_text", message: invalidTextMessage() },
    };
  }
  const tooLong = contentTooLong(input.content);
  if (tooLong) return { ok: false, error: tooLong };

  if (typeof input.title !== "string" || typeof input.language !== "string") {
    return {
      ok: false,
      error: { code: "invalid_text", message: invalidTextMessage() },
    };
  }
  const title = clampTitle(input.title.trim());
  if (!title) {
    return {
      ok: false,
      error: { code: "invalid_text", message: invalidTextMessage() },
    };
  }
  const language = clampLanguage(input.language);
  if (!language) {
    return {
      ok: false,
      error: { code: "invalid_text", message: invalidTextMessage() },
    };
  }
  const languageLabel =
    typeof input.languageLabel === "string" && input.languageLabel.trim()
      ? clampLanguageLabel(input.languageLabel)
      : language;

  return {
    ok: true,
    value: {
      id: input.id,
      title,
      language,
      languageLabel,
      content: input.content,
    },
  };
}

export function normalizeLookupFields(input: {
  id: unknown;
  language: unknown;
  edition?: unknown;
  surface: unknown;
  sentence?: unknown;
  lemma?: unknown;
  status: unknown;
}):
  | {
      ok: true;
      value: {
        id: string;
        language: string;
        edition: string;
        surface: string;
        sentence: string;
        lemma: string | null;
        status: "found" | "not_found";
      };
    }
  | { ok: false; error: LimitFailure } {
  if (!isValidId(input.id)) {
    return { ok: false, error: { code: "invalid_id", message: invalidIdMessage() } };
  }
  if (
    typeof input.surface !== "string" ||
    typeof input.language !== "string" ||
    (input.status !== "found" && input.status !== "not_found")
  ) {
    return {
      ok: false,
      error: { code: "invalid_lookup", message: invalidLookupMessage() },
    };
  }
  const language = clampLanguage(input.language);
  const surface = clampSurface(input.surface);
  if (!language || !surface) {
    return {
      ok: false,
      error: { code: "invalid_lookup", message: invalidLookupMessage() },
    };
  }
  const edition =
    typeof input.edition === "string" && input.edition
      ? clampEdition(input.edition)
      : "en";
  const sentence =
    typeof input.sentence === "string"
      ? clampLookupSentence(input.sentence)
      : "";
  const lemma =
    typeof input.lemma === "string" ? clampLemma(input.lemma) || null : null;

  return {
    ok: true,
    value: {
      id: input.id,
      language,
      edition,
      surface,
      sentence,
      lemma,
      status: input.status,
    },
  };
}

export function normalizeContextFields(input: {
  id: unknown;
  language: unknown;
  lemma: unknown;
  sentence: unknown;
}):
  | {
      ok: true;
      value: {
        id: string;
        language: string;
        lemma: string;
        sentence: string;
      };
    }
  | { ok: false; error: LimitFailure } {
  if (!isValidId(input.id)) {
    return { ok: false, error: { code: "invalid_id", message: invalidIdMessage() } };
  }
  if (
    typeof input.language !== "string" ||
    typeof input.lemma !== "string" ||
    typeof input.sentence !== "string"
  ) {
    return {
      ok: false,
      error: { code: "invalid_context", message: invalidContextMessage() },
    };
  }
  const language = clampLanguage(input.language);
  const lemma = clampLemma(input.lemma);
  const sentence = clampContextSentence(input.sentence);
  if (!language || !lemma || !sentence) {
    return {
      ok: false,
      error: { code: "invalid_context", message: invalidContextMessage() },
    };
  }
  return { ok: true, value: { id: input.id, language, lemma, sentence } };
}
