import { charLength } from "@/lib/charLength";
import { MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import {
  importContextsCapMessage,
  importLookupsCapMessage,
  importTextTooLongMessage,
  importTextsQuotaMessage,
} from "@/lib/limitMessages";
import { normalizePalette, type PaletteId } from "@/lib/palette";
import { admitsRows } from "@/lib/rowCap";
import type { ContextItem, LookupItem, TextItem } from "@/lib/store/types";
import {
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  contentTooLong,
  estimateTextBytes,
  isValidId,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import {
  clampLookupBody,
  clampLookupEdition,
  importPayloadPolicy,
  keepOldestContexts,
  normalizeContextFields,
  rawPayloadId,
  textLanguageLabel,
} from "./libraryPayload";
import { allocateUniqueTitle } from "./titles";

export type ImportSkip = {
  kind: "text" | "lookup" | "context";
  id: string;
  reason: string;
};

export type ParsedImportData = {
  texts: TextItem[];
  lookups: LookupItem[];
  contexts: ContextItem[];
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

function isTextRecord(value: unknown): value is {
  id: string;
  title: string;
  language: string;
  languageLabel?: string;
  content: string;
  created_at: number;
  updated_at?: number;
} {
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

function isLookupRecord(value: unknown): value is {
  id: string;
  language: string;
  edition?: string;
  surface: string;
  sentence?: string;
  lemma?: string | null;
  status: "found" | "not_found";
  looked_up_at: number;
  chain?: unknown;
} {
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

function isContextRecord(value: unknown): value is {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  created_at: number;
} {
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
 * Validate and normalize a version-1 export file.
 * Shared by guest import and `POST /api/account/import`.
 * Policy: {@link importPayloadPolicy}.
 */
export function parseExportPayload(raw: unknown): ParseImportResult {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid file: expected a JSON object." };
  }

  const data = raw as {
    version?: unknown;
    texts?: unknown;
    lookups?: unknown;
    contexts?: unknown;
    preferences?: {
      language?: unknown;
      languageLabel?: unknown;
      highlighting?: unknown;
      palette?: unknown;
    };
  };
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
  const texts: TextItem[] = [];
  const skipped: ImportSkip[] = [];
  let totalBytes = 0;

  for (const text of data.texts) {
    const rawId = rawPayloadId(text);
    if (!isTextRecord(text) || !isValidId(text.id)) {
      skipped.push({
        kind: "text",
        id: rawId,
        reason: !isTextRecord(text) ? "missing required fields" : "invalid id",
      });
      continue;
    }
    if (
      importPayloadPolicy.onDuplicateId === "skip" &&
      seenTextIds.has(text.id)
    ) {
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
    if (tooLong && importPayloadPolicy.onTooLongText === "refuse") {
      return {
        ok: false,
        error: importTextTooLongMessage(charLength(content)),
      };
    }
    const languageLabel = textLanguageLabel(language, text.languageLabel);
    const updatedAt =
      typeof text.updated_at === "number" && Number.isFinite(text.updated_at)
        ? text.updated_at
        : text.created_at;
    const row: TextItem = {
      id: text.id,
      title: allocateUniqueTitle(text.title, taken, languageLabel),
      language,
      languageLabel,
      content,
      created_at: text.created_at,
      updated_at: updatedAt,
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
  const lookups: LookupItem[] = [];
  for (const row of data.lookups) {
    const rawId = rawPayloadId(row);
    if (!isLookupRecord(row)) {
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
    if (
      importPayloadPolicy.onDuplicateId === "skip" &&
      seenLookupIds.has(row.id)
    ) {
      skipped.push({ kind: "lookup", id: row.id, reason: "duplicate id" });
      continue;
    }
    const language = clampLanguage(row.language);
    const body = clampLookupBody(row);
    if (!body.surface || !language.trim()) {
      skipped.push({ kind: "lookup", id: row.id, reason: "empty surface" });
      continue;
    }
    seenLookupIds.add(row.id);
    lookups.push({
      id: row.id,
      language,
      edition: clampLookupEdition(row.edition, "en"),
      surface: body.surface,
      sentence: body.sentence,
      lemma: row.lemma ? clampLemma(row.lemma) : null,
      status: row.status,
      looked_up_at: row.looked_up_at,
      ...(body.chain.length > 0 ? { chain: body.chain } : {}),
    });
  }

  type ContextCandidate = ContextItem & { sourceId: string };
  const candidates: ContextCandidate[] = [];
  for (const row of data.contexts) {
    const rawId = rawPayloadId(row);
    if (!isContextRecord(row)) {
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
    const fields = normalizeContextFields(row);
    if (!fields) {
      skipped.push({
        kind: "context",
        id: row.id,
        reason: "empty required fields",
      });
      continue;
    }
    candidates.push({
      sourceId: row.id,
      id: fields.id,
      language: fields.language,
      lemma: fields.lemma,
      sentence: fields.sentence,
      created_at: row.created_at,
    });
  }

  const kept = new Set(
    keepOldestContexts(candidates).map((item) => item.sourceId),
  );
  const uniqueContexts: ContextItem[] = [];
  for (const item of candidates) {
    if (!kept.has(item.sourceId)) {
      skipped.push({
        kind: "context",
        id: item.sourceId,
        reason: "duplicate sentence",
      });
      continue;
    }
    uniqueContexts.push({
      id: item.id,
      language: item.language,
      lemma: item.lemma,
      sentence: item.sentence,
      created_at: item.created_at,
    });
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
