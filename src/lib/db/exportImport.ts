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
import { editPreferences, readPreferences } from "@/lib/preferences";
import { tombstonesForImport } from "@/lib/sync/protocol";
import type { SyncPullResponse } from "@/lib/sync/types";
import type { GlossamerDB } from "./schema";
import { allocateUniqueTitle } from "./titles";
import { MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import {
  importContextsCapMessage,
  importLookupsCapMessage,
  importTextTooLongMessage,
  importTextsQuotaMessage,
} from "@/lib/limitMessages";
import { charLength } from "@/lib/charLength";
import { admitsRows } from "@/lib/rowCap";
import { clampLookupChain } from "@/lib/lookup/chain";
import { canonicalContexts } from "@/lib/sync/contextRules";
import type { ContextRow, GuestExport, LookupRow, TextRow } from "./types";

function stripSyncError<
  T extends { sync_error?: string; found_dirty?: boolean },
>(row: T): T {
  if (!row.sync_error && !row.found_dirty) return row;
  const next = { ...row };
  delete next.sync_error;
  delete next.found_dirty;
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
    },
    texts: texts.map(stripSyncError),
    lookups: lookups.map(stripSyncError),
    contexts: contexts.map(stripSyncError),
  };
}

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

export async function importGuestData(
  db: GlossamerDB,
  raw: unknown,
): Promise<ImportResult> {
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
  const skipped: ImportSkip[] = [];
  let totalBytes = 0;

  for (const text of data.texts) {
    const rawId = text && typeof text === "object" && "id" in text ? String((text as { id?: unknown }).id ?? "") : "";
    if (!isTextRow(text) || !isValidId(text.id)) {
      skipped.push({
        kind: "text",
        id: rawId,
        reason: !isTextRow(text) ? "missing required fields" : "invalid id",
      });
      continue;
    }
    const tooLong = contentTooLong(text.content);
    if (tooLong) {
      return {
        ok: false,
        error: importTextTooLongMessage(charLength(text.content)),
      };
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
      return { ok: false, error: importTextsQuotaMessage() };
    }
    texts.push(row);
  }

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
    const surface = clampSurface(row.surface);
    if (!surface) {
      skipped.push({ kind: "lookup", id: row.id, reason: "empty surface" });
      continue;
    }
    lookups.push({
      id: row.id,
      language: clampLanguage(row.language),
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
      ...(() => {
        const chain = clampLookupChain(row.chain);
        return chain.length > 0 ? { chain } : {};
      })(),
    });
  }

  const contexts: ContextRow[] = [];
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
    contexts.push({
      id: row.id,
      language,
      lemma,
      sentence,
      created_at: row.created_at,
      synced_at: "",
    });
  }

  const keptContextIds = new Set(
    canonicalContexts(
      contexts.map((row) => ({ ...row, createdAt: row.created_at })),
    ).map((row) => row.id),
  );
  for (const row of contexts) {
    if (keptContextIds.has(row.id)) continue;
    skipped.push({ kind: "context", id: row.id, reason: "duplicate sentence" });
  }
  const uniqueContexts = contexts.filter((row) => keptContextIds.has(row.id));
  if (!admitsRows(0, lookups.length, MAX_LOOKUPS)) {
    return { ok: false, error: importLookupsCapMessage() };
  }
  if (!admitsRows(0, uniqueContexts.length, MAX_CONTEXTS)) {
    return { ok: false, error: importContextsCapMessage() };
  }

  await db.transaction(
    "rw",
    db.texts,
    db.lookups,
    db.contexts,
    db.deletions,
    async () => {
      await Promise.all([
        db.texts.clear(),
        db.lookups.clear(),
        db.contexts.clear(),
        db.deletions.clear(),
      ]);
      if (texts.length > 0) await db.texts.bulkPut(texts);
      if (lookups.length > 0) await db.lookups.bulkPut(lookups);
      if (uniqueContexts.length > 0) await db.contexts.bulkPut(uniqueContexts);
    },
  );

  if (data.preferences && typeof data.preferences === "object") {
    const prefs = readPreferences();
    editPreferences({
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
    contexts: uniqueContexts.length,
    textIds: texts.map((row) => row.id),
    lookupIds: lookups.map((row) => row.id),
    contextIds: uniqueContexts.map((row) => row.id),
    skipped,
  };
}

/** Tombstone server ids the imported file did not keep. Does not write live rows. */
export async function writeImportTombstones(
  db: GlossamerDB,
  remote: Pick<SyncPullResponse, "texts" | "lookups" | "contexts">,
  kept: { texts: string[]; lookups: string[]; contexts: string[] },
): Promise<number> {
  const rows = [
    ...tombstonesForImport("text", remote.texts.map((row) => row.id), kept.texts),
    ...tombstonesForImport(
      "lookup",
      remote.lookups.map((row) => row.id),
      kept.lookups,
    ),
    ...tombstonesForImport(
      "context",
      remote.contexts.map((row) => row.id),
      kept.contexts,
    ),
  ];
  const now = Date.now();
  await db.transaction("rw", db.deletions, async () => {
    await db.deletions.clear();
    for (const row of rows) {
      await db.deletions.put({
        kind: row.kind,
        id: row.id,
        deleted_at: now,
        synced_at: "",
      });
    }
  });
  return rows.length;
}
