import { charLength } from "@/lib/charLength";
import { MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import {
  importContextsCapMessage,
  importLookupsCapMessage,
  importTextTooLongMessage,
  importTextsQuotaMessage,
} from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import { normalizePalette, type PaletteId } from "@/lib/palette";
import { editPreferences, readPreferences } from "@/lib/preferences";
import { admitsRows } from "@/lib/rowCap";
import { contextId } from "@/lib/sync/contextId";
import { canonicalContexts } from "@/lib/sync/contextRules";
import {
  clampContextSentence,
  clampEdition,
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  clampLookupSentence,
  clampSurface,
  contentTooLong,
  estimateTextBytes,
  isValidId,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import type { GlossamerDB } from "./schema";
import { allocateUniqueTitle } from "./titles";
import type { ContextRow, GuestExport, LookupRow, TextRow } from "./types";

function stripTransientFields<
  T extends { sync_error?: string; base_rev?: number },
>(row: T): T {
  if (!row.sync_error && row.base_rev === undefined) return row;
  const next = { ...row };
  delete next.sync_error;
  delete next.base_rev;
  return next;
}

export type ImportSkip = {
  kind: "text" | "lookup" | "context";
  id: string;
  reason: string;
};

export async function exportGuestData(db: GlossamerDB): Promise<GuestExport> {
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
      palette: prefs.palette,
    },
    texts: texts.map(stripTransientFields),
    lookups: lookups.map(stripTransientFields),
    contexts: contexts.map(stripTransientFields),
  };
}

export type ParsedImportData = {
  texts: TextRow[];
  lookups: LookupRow[];
  contexts: ContextRow[];
  preferences: {
    language?: string;
    languageLabel?: string;
    highlighting?: boolean;
    palette?: PaletteId;
  } | null;
  skipped: ImportSkip[];
};

export type ParseImportResult =
  | { ok: true; value: ParsedImportData }
  | { ok: false; error: string };

export type ImportResult =
  | {
      ok: true;
      texts: number;
      lookups: number;
      contexts: number;
      textIds: string[];
      lookupIds: string[];
      contextIds: string[];
      skipped: ImportSkip[];
    }
  | { ok: false; error: string };

function isTextRow(value: unknown): value is TextRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" &&
    typeof row.title === "string" &&
    typeof row.language === "string" &&
    typeof row.content === "string" &&
    typeof row.created_at === "number" &&
    Number.isFinite(row.created_at)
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
    typeof row.looked_up_at === "number" &&
    Number.isFinite(row.looked_up_at)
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
    typeof row.created_at === "number" &&
    Number.isFinite(row.created_at)
  );
}

/**
 * Pure validation + normalization for an export JSON payload.
 * Shared by guest/local import and `POST /api/account/import`.
 */
export function parseExportPayload(raw: unknown): ParseImportResult {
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

  const taken = new Set<string>();
  const seenTextIds = new Set<string>();
  const texts: TextRow[] = [];
  const skipped: ImportSkip[] = [];
  let totalBytes = 0;

  for (const text of data.texts) {
    const rawId =
      text && typeof text === "object" && "id" in text
        ? String((text as { id?: unknown }).id ?? "")
        : "";
    if (!isTextRow(text) || !isValidId(text.id)) {
      skipped.push({
        kind: "text",
        id: rawId,
        reason: !isTextRow(text) ? "missing required fields" : "invalid id",
      });
      continue;
    }
    if (seenTextIds.has(text.id)) {
      skipped.push({ kind: "text", id: text.id, reason: "duplicate id" });
      continue;
    }
    const language = clampLanguage(text.language);
    const content = text.content;
    if (!language.trim() || !content.trim()) {
      skipped.push({
        kind: "text",
        id: text.id,
        reason: "empty required fields",
      });
      continue;
    }
    const tooLong = contentTooLong(content);
    if (tooLong) {
      return {
        ok: false,
        error: importTextTooLongMessage(charLength(content)),
      };
    }
    const languageLabel =
      typeof text.languageLabel === "string" && text.languageLabel.trim()
        ? clampLanguageLabel(text.languageLabel)
        : language;
    const updatedAt =
      typeof text.updated_at === "number" && Number.isFinite(text.updated_at)
        ? text.updated_at
        : text.created_at;
    const row: TextRow = {
      id: text.id,
      title: allocateUniqueTitle(text.title, taken, languageLabel),
      language,
      languageLabel,
      content,
      created_at: text.created_at,
      updated_at: updatedAt,
      synced_at: "",
      base_rev: 0,
    };
    totalBytes += estimateTextBytes(row);
    const quota = quotaWouldExceed(totalBytes);
    if (quota) {
      return { ok: false, error: importTextsQuotaMessage() };
    }
    seenTextIds.add(row.id);
    texts.push(row);
  }

  const seenLookupIds = new Set<string>();
  const lookups: LookupRow[] = [];
  for (const row of data.lookups) {
    const rawId =
      row && typeof row === "object" && "id" in row
        ? String((row as { id?: unknown }).id ?? "")
        : "";
    if (!isLookupRow(row)) {
      skipped.push({
        kind: "lookup",
        id: rawId,
        reason: "missing required fields",
      });
      continue;
    }
    if (!isValidId(row.id)) {
      skipped.push({ kind: "lookup", id: rawId, reason: "invalid id" });
      continue;
    }
    if (seenLookupIds.has(row.id)) {
      skipped.push({ kind: "lookup", id: row.id, reason: "duplicate id" });
      continue;
    }
    const language = clampLanguage(row.language);
    const surface = clampSurface(row.surface);
    if (!surface || !language.trim()) {
      skipped.push({ kind: "lookup", id: row.id, reason: "empty surface" });
      continue;
    }
    seenLookupIds.add(row.id);
    lookups.push({
      id: row.id,
      language,
      edition: clampEdition(
        typeof row.edition === "string" && row.edition ? row.edition : "en",
      ),
      surface,
      sentence: clampLookupSentence(
        typeof row.sentence === "string" ? row.sentence : "",
      ),
      lemma: row.lemma ? clampLemma(row.lemma) : null,
      status: row.status,
      looked_up_at: row.looked_up_at,
      synced_at: "",
      base_rev: 0,
      ...(() => {
        const chain = clampLookupChain(row.chain);
        return chain.length > 0 ? { chain } : {};
      })(),
    });
  }

  type RawContextCandidate = {
    sourceId: string;
    row: ContextRow;
  };
  const candidates: RawContextCandidate[] = [];
  for (const row of data.contexts) {
    const rawId =
      row && typeof row === "object" && "id" in row
        ? String((row as { id?: unknown }).id ?? "")
        : "";
    if (!isContextRow(row)) {
      skipped.push({
        kind: "context",
        id: rawId,
        reason: "missing required fields",
      });
      continue;
    }
    if (!isValidId(row.id)) {
      skipped.push({ kind: "context", id: rawId, reason: "invalid id" });
      continue;
    }
    const sentence = clampContextSentence(row.sentence);
    const lemma = clampLemma(row.lemma);
    const language = clampLanguage(row.language);
    if (!sentence || !lemma || !language) {
      skipped.push({
        kind: "context",
        id: row.id,
        reason: "empty required fields",
      });
      continue;
    }
    candidates.push({
      sourceId: row.id,
      row: {
        id: contextId(language, lemma, sentence),
        language,
        lemma,
        sentence,
        created_at: row.created_at,
        synced_at: "",
        base_rev: 0,
      },
    });
  }

  const keptSourceIds = new Set(
    canonicalContexts(
      candidates.map((item) => ({
        id: item.sourceId,
        language: item.row.language,
        lemma: item.row.lemma,
        sentence: item.row.sentence,
        createdAt: item.row.created_at,
      })),
    ).map((item) => item.id),
  );
  const uniqueContexts: ContextRow[] = [];
  for (const item of candidates) {
    if (!keptSourceIds.has(item.sourceId)) {
      skipped.push({
        kind: "context",
        id: item.sourceId,
        reason: "duplicate sentence",
      });
      continue;
    }
    uniqueContexts.push(item.row);
  }

  if (!admitsRows(0, lookups.length, MAX_LOOKUPS)) {
    return { ok: false, error: importLookupsCapMessage() };
  }
  if (!admitsRows(0, uniqueContexts.length, MAX_CONTEXTS)) {
    return { ok: false, error: importContextsCapMessage() };
  }

  let parsedPrefs: ParsedImportData["preferences"] = null;
  if (data.preferences && typeof data.preferences === "object") {
    parsedPrefs = {
      ...(typeof data.preferences.language === "string"
        ? { language: clampLanguage(data.preferences.language) }
        : {}),
      ...(typeof data.preferences.languageLabel === "string"
        ? { languageLabel: clampLanguageLabel(data.preferences.languageLabel) }
        : {}),
      ...(typeof data.preferences.highlighting === "boolean"
        ? { highlighting: data.preferences.highlighting }
        : {}),
      ...(typeof data.preferences.palette === "string"
        ? { palette: normalizePalette(data.preferences.palette) }
        : {}),
    };
  }

  return {
    ok: true,
    value: {
      texts,
      lookups,
      contexts: uniqueContexts,
      preferences: parsedPrefs,
      skipped,
    },
  };
}

export async function importGuestData(
  db: GlossamerDB,
  raw: unknown,
): Promise<ImportResult> {
  const parsed = parseExportPayload(raw);
  if (!parsed.ok) return parsed;

  const { texts, lookups, contexts, preferences, skipped } = parsed.value;

  await db.transaction(
    "rw",
    [db.texts, db.lookups, db.contexts, db.deletions, db.meta],
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
        db.deletions.clear(),
        db.meta.clear(),
      ]);
      if (texts.length > 0) await db.texts.bulkPut(texts);
      if (lookups.length > 0) await db.lookups.bulkPut(lookups);
      if (contexts.length > 0) await db.contexts.bulkPut(contexts);
    },
  );

  if (preferences) {
    const prefs = readPreferences();
    editPreferences({
      language: preferences.language ?? prefs.language,
      languageLabel: preferences.languageLabel ?? prefs.languageLabel,
      highlighting: preferences.highlighting ?? prefs.highlighting,
      palette: preferences.palette ?? prefs.palette,
    });
  }

  return {
    ok: true,
    texts: texts.length,
    lookups: lookups.length,
    contexts: contexts.length,
    textIds: texts.map((row) => row.id),
    lookupIds: lookups.map((row) => row.id),
    contextIds: contexts.map((row) => row.id),
    skipped,
  };
}
