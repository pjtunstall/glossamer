import { MAX_CONTEXTS, MAX_LOOKUPS, MAX_TEXTS_MB } from "@/lib/config";
import { textLimitLabel } from "@/lib/textLimit";

/** Machine-readable limit failure codes (API + local storage). */
export type LimitCode =
  | "text_too_long"
  | "texts_quota"
  | "lookups_cap"
  | "contexts_cap"
  | "invalid_id"
  | "invalid_text"
  | "invalid_lookup"
  | "invalid_context"
  | "db_constraint";

export type LimitFailure = {
  code: LimitCode;
  message: string;
  /** Optional row id when a specific item failed. */
  id?: string;
};

/** User-facing copy for a text that exceeds {@link MAX_TEXT_CHARS}. */
export function textTooLongMessage(length: number): string {
  return `Text is too long (${length.toLocaleString()} characters). Maximum is ${textLimitLabel()}.`;
}

/** User-facing copy when total saved texts would exceed {@link MAX_TEXTS_MB}. */
export function textsQuotaMessage(): string {
  return `Saved texts would exceed ${MAX_TEXTS_MB} MB. Remove a text and try again.`;
}

/** Import refused because the file itself is over the text total. Stored rows stay. */
export function importTextsQuotaMessage(): string {
  return `This file would exceed ${MAX_TEXTS_MB} MB of saved texts. Nothing was imported, and the passages already stored stay. Make the file smaller and try again.`;
}

/** Import refused because one passage is over the per-text cap. Stored rows stay. */
export function importTextTooLongMessage(length: number): string {
  return `${textTooLongMessage(length)} Nothing was imported, and the passages already stored stay.`;
}

/** Import refused because the file has too many lookup rows. Stored rows stay. */
export function importLookupsCapMessage(): string {
  return `This file has more than ${MAX_LOOKUPS.toLocaleString()} lookup rows. Nothing was imported, and the history already stored stays.`;
}

/** Import refused because the file has too many context sentences. Stored rows stay. */
export function importContextsCapMessage(): string {
  return `This file has more than ${MAX_CONTEXTS.toLocaleString()} context sentences. Nothing was imported, and the sentences already stored stay.`;
}

export function lookupsCapMessage(): string {
  return `Lookup history is full (${MAX_LOOKUPS.toLocaleString()} words). Remove a history row and try again.`;
}

export function contextsCapMessage(): string {
  return `Saved context sentences are full (${MAX_CONTEXTS.toLocaleString()}). Remove a history row and try again.`;
}

export function invalidIdMessage(): string {
  return "That item has an invalid id and could not be saved.";
}

export function invalidTextMessage(): string {
  return "That text is missing a title, language, or content and could not be saved.";
}

export function invalidLookupMessage(): string {
  return "That lookup is incomplete and could not be saved.";
}

export function invalidContextMessage(): string {
  return "That context sentence is incomplete and could not be saved.";
}

export function dbConstraintMessage(): string {
  return "Could not save that item.";
}
