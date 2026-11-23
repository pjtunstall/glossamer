import { MAX_TEXT_CHARS, PAGE_SIZE } from "@/lib/config";

/** How many reader pages {@link MAX_TEXT_CHARS} is, for human-facing copy. */
export function textLimitPages(): number {
  return Math.max(1, Math.round(MAX_TEXT_CHARS / PAGE_SIZE));
}

/**
 * Paste / sync character limit with a page estimate.
 * Example: "20,000 characters (about 4 reader pages)"
 */
export function textLimitLabel(): string {
  const pages = textLimitPages();
  const pageWord = pages === 1 ? "page" : "pages";
  return `${MAX_TEXT_CHARS.toLocaleString()} characters (about ${pages} reader ${pageWord})`;
}

/** @deprecated Use {@link textLimitLabel}. */
export const syncTextLimitLabel = textLimitLabel;
