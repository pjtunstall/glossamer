export type TextEditKind = "noop" | "inplace";

type TextEditSnapshot = {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

type TextEditDraft = {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

/**
 * How a save of an open text should be stored.
 * Unchanged drafts do nothing; any edit (title, language, or content) updates
 * the existing row in place and marks it dirty (`synced_at: ""`) while keeping
 * its `base_rev`.
 */
export function textEditKind(
  original: TextEditSnapshot,
  next: TextEditDraft,
): TextEditKind {
  if (
    original.title === next.title &&
    original.language === next.language &&
    original.languageLabel === next.languageLabel &&
    original.content === next.content
  ) {
    return "noop";
  }
  return "inplace";
}
