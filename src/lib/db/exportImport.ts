import { charLength } from "@/lib/charLength";
import { MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import {
  importContextsCapMessage,
  importLookupsCapMessage,
  importTextTooLongMessage,
  importTextsQuotaMessage,
} from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import { normalizePalette, type PaletteId } from "@/lib/palette";
import { admitsRows } from "@/lib/rowCap";
import type { ContextItem, LookupItem, TextItem } from "@/lib/store/types";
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

function keepOldestContexts<
  T extends {
    sourceId: string;
    language: string;
    lemma: string;
    sentence: string;
    created_at: number;
  },
>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.language}\0${row.lemma}\0${row.sentence}`;
    const current = best.get(key);
    if (
      !current ||
      row.created_at < current.created_at ||
      (row.created_at === current.created_at && row.sourceId < current.sourceId)
    ) {
      best.set(key, row);
    }
  }
  return [...best.values()];
}

/**
 * Validate and normalize a version-1 export file.
 * Shared by guest import and `POST /api/account/import`.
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
    const rawId =
      text && typeof text === "object" && "id" in text
        ? String((text as { id?: unknown }).id ?? "")
        : "";
    if (!isTextRecord(text) || !isValidId(text.id)) {
      skipped.push({
        kind: "text",
        id: rawId,
        reason: !isTextRecord(text) ? "missing required fields" : "invalid id",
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
    const rawId =
      row && typeof row === "object" && "id" in row
        ? String((row as { id?: unknown }).id ?? "")
        : "";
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
    const chain = clampLookupChain(row.chain);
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
      ...(chain.length > 0 ? { chain } : {}),
    });
  }

  type ContextCandidate = ContextItem & { sourceId: string };
  const candidates: ContextCandidate[] = [];
  for (const row of data.contexts) {
    const rawId =
      row && typeof row === "object" && "id" in row
        ? String((row as { id?: unknown }).id ?? "")
        : "";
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
      id: contextId(language, lemma, sentence),
      language,
      lemma,
      sentence,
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
