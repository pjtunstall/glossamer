import { truncateChars } from "@/lib/charLength";
import {
  clampEdition,
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  clampLookupSentence,
  clampSurface,
  clampContextSentence,
  contentTooLong,
  estimateTextBytes,
  isValidId,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import { MAX_ID_CHARS } from "@/lib/config";
import { readPreferences, writePreferences } from "@/lib/preferences";
import { getDb } from "./schema";
import { allocateUniqueTitle } from "./titles";
import type { ContextRow, GuestExport, LookupRow, TextRow } from "./types";

export async function exportGuestData(): Promise<GuestExport> {
  const db = getDb();
  const [texts, lookups, contexts] = await Promise.all([
    db.texts.toArray(),
    db.lookups.toArray(),
    db.contexts.toArray(),
  ]);
  const prefs = readPreferences();

  return {
    version: 1,
    exported_at: new Date().toISOString(),
    preferences: {
      language: prefs.language,
      languageLabel: prefs.languageLabel,
      highlighting: prefs.highlighting,
    },
    texts,
    lookups,
    contexts,
  };
}

export type ImportResult =
  | { ok: true; texts: number; lookups: number; contexts: number }
  | { ok: false; error: string };

function isTextRow(value: unknown): value is TextRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    typeof row.title === "string" &&
    typeof row.language === "string" &&
    typeof row.content === "string" &&
    typeof row.created_at === "number"
  );
}

function isLookupRow(value: unknown): value is LookupRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    typeof row.language === "string" &&
    typeof row.surface === "string" &&
    (row.status === "found" || row.status === "not_found") &&
    typeof row.looked_up_at === "number"
  );
}

function isContextRow(value: unknown): value is ContextRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    typeof row.language === "string" &&
    typeof row.lemma === "string" &&
    typeof row.sentence === "string" &&
    typeof row.created_at === "number"
  );
}

export async function importGuestData(raw: unknown): Promise<ImportResult> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid file: expected a JSON object." };
  }

  const data = raw as Partial<GuestExport>;
  if (data.version !== 1) {
    return { ok: false, error: "Unsupported export version." };
  }
  if (
    !Array.isArray(data.texts) ||
    !Array.isArray(data.lookups) ||
    !Array.isArray(data.contexts)
  ) {
    return { ok: false, error: "Export is missing texts, lookups, or contexts." };
  }

  // Imported rows are pending upload; never keep a prior synced_at.
  // Empty / colliding titles get the same defaults and serials as save/sync.
  const taken = new Set<string>();
  const texts: TextRow[] = [];
  let totalBytes = 0;

  for (const text of data.texts) {
    if (!isTextRow(text) || !isValidId(text.id)) continue;
    const tooLong = contentTooLong(text.content);
    if (tooLong) {
      return { ok: false, error: tooLong.message };
    }
    const languageLabel =
      typeof text.languageLabel === "string"
        ? clampLanguageLabel(text.languageLabel)
        : clampLanguage(text.language);
    const row: TextRow = {
      id: text.id,
      title: allocateUniqueTitle(text.title, taken, languageLabel),
      language: clampLanguage(text.language),
      languageLabel,
      content: text.content,
      created_at: text.created_at,
      synced_at: "",
    };
    totalBytes += estimateTextBytes(row);
    const quota = quotaWouldExceed(totalBytes);
    if (quota) {
      return { ok: false, error: quota.message };
    }
    texts.push(row);
  }

  const lookups: LookupRow[] = data.lookups.filter(isLookupRow).map((row) => ({
    id: truncateChars(row.id, MAX_ID_CHARS),
    language: clampLanguage(row.language),
    edition: clampEdition(
      typeof row.edition === "string" && row.edition ? row.edition : "en",
    ),
    surface: clampSurface(row.surface),
    sentence: clampLookupSentence(
      typeof row.sentence === "string" ? row.sentence : "",
    ),
    lemma: row.lemma ? clampLemma(row.lemma) : null,
    status: row.status,
    looked_up_at: row.looked_up_at,
    synced_at: "",
  }));

  const contexts: ContextRow[] = [];
  for (const row of data.contexts) {
    if (!isContextRow(row) || !isValidId(row.id)) continue;
    const sentence = clampContextSentence(row.sentence);
    const lemma = clampLemma(row.lemma);
    const language = clampLanguage(row.language);
    if (!sentence || !lemma || !language) continue;
    contexts.push({
      id: row.id,
      language,
      lemma,
      sentence,
      created_at: row.created_at,
      synced_at: "",
    });
  }

  const db = getDb();
  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
      ]);
      if (texts.length > 0) await db.texts.bulkPut(texts);
      if (lookups.length > 0) await db.lookups.bulkPut(lookups);
      if (contexts.length > 0) await db.contexts.bulkPut(contexts);
    },
  );

  if (data.preferences && typeof data.preferences === "object") {
    const prefs = readPreferences();
    writePreferences({
      ...prefs,
      language:
        typeof data.preferences.language === "string"
          ? clampLanguage(data.preferences.language)
          : prefs.language,
      languageLabel:
        typeof data.preferences.languageLabel === "string"
          ? clampLanguageLabel(data.preferences.languageLabel)
          : prefs.languageLabel,
      highlighting:
        typeof data.preferences.highlighting === "boolean"
          ? data.preferences.highlighting
          : prefs.highlighting,
    });
  }

  return {
    ok: true,
    texts: texts.length,
    lookups: lookups.length,
    contexts: contexts.length,
  };
}
