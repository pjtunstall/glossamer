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
  const texts = data.texts.filter(isTextRow).map((text) => {
    const languageLabel =
      typeof (text as TextRow).languageLabel === "string"
        ? (text as TextRow).languageLabel
        : text.language;
    return {
      ...text,
      title: allocateUniqueTitle(text.title, taken, languageLabel),
      languageLabel,
      synced_at: "",
    };
  });
  const lookups = (data.lookups as LookupRow[]).map((row) => ({
    ...row,
    synced_at: "",
  }));
  const contexts = (data.contexts as ContextRow[]).map((row) => ({
    ...row,
    synced_at: "",
  }));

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
          ? data.preferences.language
          : prefs.language,
      languageLabel:
        typeof data.preferences.languageLabel === "string"
          ? data.preferences.languageLabel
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
