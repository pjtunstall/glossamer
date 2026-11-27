export type TextEditKind = "noop" | "title" | "inplace" | "replace";

type TextEditSnapshot = {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  synced_at: string;
};

type TextEditDraft = {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

/** How a save of an open text should be stored. Body changes on a synced row replace it. */
export function textEditKind(
  original: TextEditSnapshot,
  next: TextEditDraft,
): TextEditKind {
  const bodySame =
    original.content === next.content &&
    original.language === next.language &&
    original.languageLabel === next.languageLabel;
  const titleSame = original.title === next.title;
  if (bodySame && titleSame) return "noop";
  if (bodySame) return "title";
  if (original.synced_at) return "replace";
  return "inplace";
}
