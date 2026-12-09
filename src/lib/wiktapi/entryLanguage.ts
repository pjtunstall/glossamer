import { labelLanguage } from "@/lib/languages/label";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function senseCount(record: Record<string, unknown>): number {
  return Array.isArray(record.senses) ? record.senses.length : 0;
}

function hasLangCode(record: Record<string, unknown>): boolean {
  return typeof record.lang_code === "string" && record.lang_code.length > 0;
}

/** True when a word body has entries that do not name a language. */
export function wordEntriesNeedLanguage(raw: unknown): boolean {
  const record = asRecord(raw);
  if (!record || !Array.isArray(record.entries) || record.entries.length === 0) {
    return false;
  }
  return record.entries.some((entry) => {
    const row = asRecord(entry);
    return row !== null && !hasLangCode(row);
  });
}

export function entriesHaveLanguage(
  entries: Array<{ lang_code?: string }>,
): boolean {
  return entries.every(
    (entry) => typeof entry.lang_code === "string" && entry.lang_code.length > 0,
  );
}

/**
 * Copy `lang_code`, an English language name, and `pos` from a Wiktapi
 * `/definitions` body onto word entries that lack them.
 * Leaves `raw` unchanged and returns false when the two lists cannot be paired.
 */
export function stampEntryLanguages(raw: unknown, definitions: unknown): boolean {
  const record = asRecord(raw);
  const defs = asRecord(definitions);
  if (!record || !Array.isArray(record.entries)) return false;
  if (!defs || !Array.isArray(defs.definitions)) return false;
  if (record.entries.length !== defs.definitions.length) return false;

  const pairs: Array<{
    entry: Record<string, unknown>;
    def: Record<string, unknown>;
  }> = [];

  for (let index = 0; index < record.entries.length; index++) {
    const entry = asRecord(record.entries[index]);
    const def = asRecord(defs.definitions[index]);
    if (!entry || !def) return false;
    if (senseCount(entry) !== senseCount(def)) return false;
    pairs.push({ entry, def });
  }

  for (const { entry, def } of pairs) {
    if (
      !hasLangCode(entry) &&
      typeof def.lang_code === "string" &&
      def.lang_code.length > 0
    ) {
      entry.lang_code = def.lang_code;
      if (typeof entry.lang !== "string" || entry.lang.length === 0) {
        entry.lang = labelLanguage(def.lang_code);
      }
    }
    if (
      (typeof entry.pos !== "string" || entry.pos.length === 0) &&
      typeof def.pos === "string" &&
      def.pos.length > 0
    ) {
      entry.pos = def.pos;
    }
  }

  return true;
}
