import Dexie from "dexie";
import { EDITION, LOOKUP_PAGE_SIZE, MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { contextSentenceStillUsed } from "@/lib/contextStillUsed";
import { parseExportPayload } from "@/lib/db/exportImport";
import { getLeanGuestDb, type GuestDB } from "@/lib/db/guestDb";
import { allocateUniqueTitle, normalizeTitle } from "@/lib/db/titles";
import {
  contextsCapMessage,
  invalidIdMessage,
  invalidTextMessage,
  lookupsCapMessage,
} from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import { compareLookupKeys, lookupPageFromNewest } from "@/lib/lookup/historyPage";
import { admitsRows } from "@/lib/rowCap";
import {
  clampContextSentence,
  clampEdition,
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  clampLookupSentence,
  contentTooLong,
  estimateTextBytes,
  isValidId,
  normalizeLookupFields,
  normalizeTextFields,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import {
  readGuestPreferences,
  writeGuestPreferences,
} from "./guestPreferences";
import type {
  BootstrapResult,
  CreateTextInput,
  ImportLibraryOutput,
  LibraryStore,
  PromoteLookupOutput,
  RecordLookupInput,
  RecordLookupOutput,
  UpdateTextInput,
} from "./LibraryStore";
import type {
  ContextItem,
  ExportPayload,
  GuestSnapshot,
  LookupCursor,
  LookupItem,
  LookupPage,
  StoreResult,
  TextItem,
  UserPreferences,
} from "./types";

function textBytes(text: {
  title: string;
  language: string;
  languageLabel: string;
  content: string;
}): number {
  return estimateTextBytes(text);
}

function sortTexts(rows: TextItem[]): TextItem[] {
  return [...rows].sort((a, b) =>
    a.created_at !== b.created_at
      ? a.created_at - b.created_at
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0,
  );
}

function sortLookups(rows: LookupItem[]): LookupItem[] {
  return [...rows].sort((a, b) => compareLookupKeys(b, a));
}

function sortContexts(rows: ContextItem[]): ContextItem[] {
  return [...rows].sort((a, b) =>
    a.created_at !== b.created_at
      ? a.created_at - b.created_at
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0,
  );
}

async function addContextInTx(
  db: GuestDB,
  input: { language: string; lemma: string; sentence: string },
): Promise<string | undefined> {
  const language = clampLanguage(input.language);
  const lemma = clampLemma(input.lemma);
  const sentence = clampContextSentence(input.sentence);
  if (!language || !lemma || !sentence) return undefined;

  const id = contextId(language, lemma, sentence);
  const existing = await db.contexts.get(id);
  if (existing) return undefined;

  const siblings = await db.contexts
    .where("[language+lemma]")
    .equals([language, lemma])
    .toArray();
  if (siblings.some((row) => row.sentence === sentence)) {
    return undefined;
  }

  const count = await db.contexts.count();
  if (!admitsRows(count, 1, MAX_CONTEXTS)) {
    return contextsCapMessage();
  }

  await db.contexts.put({
    id,
    language,
    lemma,
    sentence,
    created_at: Temporal.Now.instant().epochMilliseconds,
  });
  return undefined;
}

async function listContextSentencesInTx(
  db: GuestDB,
  language: string,
  lemma: string,
): Promise<string[]> {
  const rows = await db.contexts
    .where("[language+lemma]")
    .equals([language, lemma])
    .toArray();
  return sortContexts(rows).map((row) => row.sentence);
}

export type GuestStoreOptions = {
  getDb?: () => GuestDB;
  storage?: Storage | null;
};

/**
 * Local-only `LibraryStore` backed by `glossamer-guest` IndexedDB and
 * `localStorage` guest preferences. Zero sync metadata.
 */
export function createGuestStore(options: GuestStoreOptions = {}): LibraryStore {
  const resolveDb = options.getDb ?? getLeanGuestDb;
  const storage = options.storage;

  return {
    kind: "guest",
    userId: null,

    async bootstrap(): Promise<StoreResult<BootstrapResult>> {
      const db = resolveDb();
      const texts = sortTexts(await db.texts.toArray());
      const preferences = readGuestPreferences(storage);
      return { ok: true, value: { preferences, texts } };
    },

    async listTexts(): Promise<StoreResult<TextItem[]>> {
      const db = resolveDb();
      return { ok: true, value: sortTexts(await db.texts.toArray()) };
    },

    async createText(input: CreateTextInput): Promise<StoreResult<TextItem>> {
      const id = input.id ?? crypto.randomUUID();
      if (!isValidId(id)) {
        return {
          ok: false,
          error: { code: "invalid_id", message: invalidIdMessage() },
        };
      }
      const tooLong = contentTooLong(input.content);
      if (tooLong) return { ok: false, error: tooLong };

      const language = clampLanguage(input.language);
      if (!language) {
        return {
          ok: false,
          error: { code: "invalid_text", message: invalidTextMessage() },
        };
      }
      const languageLabel = input.languageLabel.trim()
        ? clampLanguageLabel(input.languageLabel)
        : language;

      const db = resolveDb();
      return db.transaction("rw", db.texts, async () => {
        const existingRow = await db.texts.get(id);
        if (existingRow) {
          return { ok: true as const, value: existingRow };
        }

        const all = await db.texts.toArray();
        const taken = new Set<string>();
        let usedBytes = 0;
        for (const row of all) {
          taken.add(normalizeTitle(row.title, row.languageLabel));
          usedBytes += textBytes(row);
        }

        const uniqueTitle = allocateUniqueTitle(
          input.title,
          taken,
          languageLabel,
        );
        const normalized = normalizeTextFields({
          id,
          title: uniqueTitle,
          language,
          languageLabel,
          content: input.content,
        });
        if (!normalized.ok) {
          return { ok: false as const, error: normalized.error };
        }

        const now = Temporal.Now.instant().epochMilliseconds;
        const item: TextItem = {
          id: normalized.value.id,
          title: normalized.value.title,
          language: normalized.value.language,
          languageLabel: normalized.value.languageLabel,
          content: normalized.value.content,
          created_at: now,
          updated_at: now,
        };

        const quota = quotaWouldExceed(usedBytes + textBytes(item));
        if (quota) return { ok: false as const, error: quota };

        await db.texts.put(item);
        return { ok: true as const, value: item };
      });
    },

    async updateText(
      id: string,
      patch: UpdateTextInput,
    ): Promise<StoreResult<TextItem>> {
      if (!isValidId(id)) {
        return {
          ok: false,
          error: { code: "invalid_id", message: invalidIdMessage() },
        };
      }
      if (patch.content !== undefined) {
        const tooLong = contentTooLong(patch.content);
        if (tooLong) return { ok: false, error: tooLong };
      }

      const db = resolveDb();
      return db.transaction("rw", db.texts, async () => {
        const existing = await db.texts.get(id);
        if (!existing) {
          return {
            ok: false as const,
            error: { code: "not_found" as const, message: "Text not found." },
          };
        }

        const nextLanguage =
          patch.language !== undefined
            ? clampLanguage(patch.language)
            : existing.language;
        if (!nextLanguage) {
          return {
            ok: false as const,
            error: { code: "invalid_text" as const, message: invalidTextMessage() },
          };
        }
        const nextLanguageLabel =
          patch.languageLabel !== undefined
            ? patch.languageLabel.trim()
              ? clampLanguageLabel(patch.languageLabel)
              : nextLanguage
            : existing.languageLabel;
        const nextContent =
          patch.content !== undefined ? patch.content : existing.content;

        const all = await db.texts.toArray();
        const taken = new Set<string>();
        let otherBytes = 0;
        for (const row of all) {
          if (row.id === id) continue;
          taken.add(normalizeTitle(row.title, row.languageLabel));
          otherBytes += textBytes(row);
        }

        const nextTitle =
          patch.title !== undefined
            ? allocateUniqueTitle(patch.title, taken, nextLanguageLabel)
            : existing.title;

        const normalized = normalizeTextFields({
          id,
          title: nextTitle,
          language: nextLanguage,
          languageLabel: nextLanguageLabel,
          content: nextContent,
        });
        if (!normalized.ok) {
          return { ok: false as const, error: normalized.error };
        }

        const updated: TextItem = {
          id: existing.id,
          title: normalized.value.title,
          language: normalized.value.language,
          languageLabel: normalized.value.languageLabel,
          content: normalized.value.content,
          created_at: existing.created_at,
          updated_at: Temporal.Now.instant().epochMilliseconds,
        };

        const quota = quotaWouldExceed(otherBytes + textBytes(updated));
        if (quota) return { ok: false as const, error: quota };

        await db.texts.put(updated);
        return { ok: true as const, value: updated };
      });
    },

    async deleteText(id: string): Promise<StoreResult<void>> {
      const db = resolveDb();
      await db.texts.delete(id);
      return { ok: true, value: undefined };
    },

    async listLookups(
      language: string,
      cursor?: LookupCursor | null,
    ): Promise<StoreResult<LookupPage>> {
      const db = resolveDb();
      const lang = clampLanguage(language);
      if (!lang) return { ok: true, value: { lookups: [], next: null } };

      const upper = cursor
        ? [lang, cursor.looked_up_at, cursor.id]
        : [lang, Dexie.maxKey, Dexie.maxKey];
      const rows = await db.lookups
        .where("[language+looked_up_at+id]")
        .between(
          [lang, Dexie.minKey, Dexie.minKey],
          upper,
          true,
          !cursor,
        )
        .reverse()
        .limit(LOOKUP_PAGE_SIZE + 1)
        .toArray();
      return {
        ok: true,
        value: lookupPageFromNewest(rows, LOOKUP_PAGE_SIZE),
      };
    },

    async recordLookup(
      input: RecordLookupInput,
    ): Promise<StoreResult<RecordLookupOutput>> {
      const id = input.id ?? crypto.randomUUID();
      const normalized = normalizeLookupFields({
        id,
        language: input.language,
        edition: clampEdition(EDITION),
        surface: input.surface,
        sentence: input.sentence,
        lemma: input.lemma,
        status: input.status,
      });
      if (!normalized.ok) {
        return { ok: false, error: normalized.error };
      }

      const chain = clampLookupChain(input.chain);
      const db = resolveDb();

      return db.transaction("rw", [db.lookups, db.contexts], async () => {
        let lookup = await db.lookups.get(id);
        if (!lookup) {
          const count = await db.lookups.count();
          if (!admitsRows(count, 1, MAX_LOOKUPS)) {
            return {
              ok: false as const,
              error: {
                code: "lookups_cap" as const,
                message: lookupsCapMessage(),
              },
            };
          }
          lookup = {
            id: normalized.value.id,
            language: normalized.value.language,
            edition: normalized.value.edition,
            surface: normalized.value.surface,
            sentence: normalized.value.sentence,
            lemma: normalized.value.lemma,
            status: normalized.value.status,
            looked_up_at: Temporal.Now.instant().epochMilliseconds,
            ...(chain.length > 0 ? { chain } : {}),
          };
          await db.lookups.put(lookup);
        }

        let contextError: string | undefined;
        if (lookup.status === "found" && lookup.lemma) {
          contextError = await addContextInTx(db, {
            language: lookup.language,
            lemma: lookup.lemma,
            sentence: lookup.sentence,
          });
        }

        const contexts = lookup.lemma
          ? await listContextSentencesInTx(db, lookup.language, lookup.lemma)
          : [];

        return {
          ok: true as const,
          value: {
            lookup,
            contexts,
            ...(contextError ? { contextError } : {}),
          },
        };
      });
    },

    async promoteLookup(
      id: string,
      next: { lemma: string | null; chain: string[] },
    ): Promise<StoreResult<PromoteLookupOutput>> {
      const db = resolveDb();
      return db.transaction("rw", [db.lookups, db.contexts], async () => {
        const existing = await db.lookups.get(id);
        if (!existing) {
          return {
            ok: false as const,
            error: { code: "not_found" as const, message: "Lookup not found." },
          };
        }

        let lookup = existing;
        let promoted = false;
        if (existing.status === "not_found") {
          const chain = clampLookupChain(next.chain);
          lookup = {
            ...existing,
            status: "found",
            lemma: next.lemma ? clampLemma(next.lemma) || null : null,
            ...(chain.length > 0 ? { chain } : {}),
          };
          if (chain.length === 0) delete lookup.chain;
          await db.lookups.put(lookup);
          promoted = true;
        }

        let contextError: string | undefined;
        if (lookup.status === "found" && lookup.lemma) {
          contextError = await addContextInTx(db, {
            language: lookup.language,
            lemma: lookup.lemma,
            sentence: lookup.sentence,
          });
        }

        const contexts = lookup.lemma
          ? await listContextSentencesInTx(db, lookup.language, lookup.lemma)
          : [];

        return {
          ok: true as const,
          value: {
            lookup,
            promoted,
            contexts,
            ...(contextError ? { contextError } : {}),
          },
        };
      });
    },

    async deleteLookup(id: string): Promise<StoreResult<void>> {
      const db = resolveDb();
      await db.transaction("rw", [db.lookups, db.contexts], async () => {
        const removed = await db.lookups.get(id);
        await db.lookups.delete(id);
        if (!removed?.lemma) return;

        const ctxSentence = clampContextSentence(removed.sentence);
        if (!ctxSentence) return;

        const siblings = await db.lookups
          .where("[language+lemma]")
          .equals([removed.language, removed.lemma])
          .toArray();
        const stillUsed = contextSentenceStillUsed(
          siblings.filter((row) => row.id !== id).map((row) => row.sentence),
          ctxSentence,
        );
        if (stillUsed) return;

        const matchingContexts = await db.contexts
          .where("[language+lemma]")
          .equals([removed.language, removed.lemma])
          .toArray();
        for (const ctx of matchingContexts) {
          if (ctx.sentence === ctxSentence) {
            await db.contexts.delete(ctx.id);
          }
        }
      });
      return { ok: true, value: undefined };
    },

    async readPreferences(): Promise<StoreResult<UserPreferences | null>> {
      return { ok: true, value: readGuestPreferences(storage) };
    },

    async listContexts(
      language: string,
      lemma: string,
    ): Promise<StoreResult<string[]>> {
      const lang = clampLanguage(language);
      const lem = clampLemma(lemma);
      if (!lang || !lem) return { ok: true, value: [] };
      const db = resolveDb();
      return {
        ok: true,
        value: await listContextSentencesInTx(db, lang, lem),
      };
    },

    async savePreferences(
      patch: Partial<UserPreferences>,
    ): Promise<StoreResult<UserPreferences>> {
      return { ok: true, value: writeGuestPreferences(patch, storage) };
    },

    async exportData(): Promise<StoreResult<ExportPayload>> {
      const db = resolveDb();
      const [texts, lookups, contexts] = await Promise.all([
        db.texts.toArray(),
        db.lookups.toArray(),
        db.contexts.toArray(),
      ]);
      const preferences = readGuestPreferences(storage);
      return {
        ok: true,
        value: {
          version: 1,
          exported_at: Temporal.Now.instant().toString(),
          preferences,
          texts: sortTexts(texts),
          lookups: sortLookups(lookups),
          contexts: sortContexts(contexts),
        },
      };
    },

    async importData(raw: unknown): Promise<StoreResult<ImportLibraryOutput>> {
      const parsed = parseExportPayload(raw);
      if (!parsed.ok) {
        return {
          ok: false,
          error: { code: "db_constraint", message: parsed.error },
        };
      }

      const {
        texts: parsedTexts,
        lookups: parsedLookups,
        contexts: parsedContexts,
        preferences: parsedPrefs,
        skipped,
      } = parsed.value;

      const cleanTexts: TextItem[] = parsedTexts.map((row) => ({
        id: row.id,
        title: row.title,
        language: row.language,
        languageLabel: row.languageLabel,
        content: row.content,
        created_at: row.created_at,
        updated_at: row.updated_at ?? row.created_at,
      }));
      const cleanLookups: LookupItem[] = parsedLookups.map((row) => ({
        id: row.id,
        language: row.language,
        edition: row.edition,
        surface: row.surface,
        sentence: clampLookupSentence(row.sentence),
        lemma: row.lemma,
        status: row.status,
        looked_up_at: row.looked_up_at,
        ...(row.chain && row.chain.length > 0 ? { chain: row.chain } : {}),
      }));
      const cleanContexts: ContextItem[] = parsedContexts.map((row) => ({
        id: contextId(row.language, row.lemma, row.sentence),
        language: row.language,
        lemma: row.lemma,
        sentence: row.sentence,
        created_at: row.created_at,
      }));

      const db = resolveDb();
      await db.transaction(
        "rw",
        [db.texts, db.lookups, db.contexts],
        async () => {
          await Promise.all([
            db.texts.clear(),
            db.lookups.clear(),
            db.contexts.clear(),
          ]);
          if (cleanTexts.length > 0) await db.texts.bulkPut(cleanTexts);
          if (cleanLookups.length > 0) await db.lookups.bulkPut(cleanLookups);
          if (cleanContexts.length > 0) await db.contexts.bulkPut(cleanContexts);
        },
      );

      let nextPrefs: UserPreferences | null = null;
      if (parsedPrefs) {
        nextPrefs = writeGuestPreferences(parsedPrefs, storage);
      } else {
        nextPrefs = readGuestPreferences(storage);
      }

      return {
        ok: true,
        value: {
          counts: {
            texts: cleanTexts.length,
            lookups: cleanLookups.length,
            contexts: cleanContexts.length,
          },
          preferences: nextPrefs,
          skipped,
        },
      };
    },
  };
}

/** True when `glossamer-guest` has at least one text, lookup, or context row. */
export async function hasGuestData(
  db: GuestDB = getLeanGuestDb(),
): Promise<boolean> {
  const counts = await countGuestData(db);
  return counts.texts + counts.lookups + counts.contexts > 0;
}

/** Count local guest rows without reading full passage contents. */
export async function countGuestData(
  db: GuestDB = getLeanGuestDb(),
): Promise<{ texts: number; lookups: number; contexts: number }> {
  const [texts, lookups, contexts] = await Promise.all([
    db.texts.count(),
    db.lookups.count(),
    db.contexts.count(),
  ]);
  return { texts, lookups, contexts };
}

/** Read all local guest rows to send to `POST /api/account/bring`. */
export async function readGuestSnapshot(
  db: GuestDB = getLeanGuestDb(),
): Promise<GuestSnapshot> {
  const [texts, lookups, contexts] = await Promise.all([
    db.texts.toArray(),
    db.lookups.toArray(),
    db.contexts.toArray(),
  ]);
  return {
    texts: sortTexts(texts),
    lookups: sortLookups(lookups),
    contexts: sortContexts(contexts),
  };
}

/** Clear all local guest rows (after "Bring" succeeds, or from Clear data). */
export async function clearGuestData(
  db: GuestDB = getLeanGuestDb(),
): Promise<void> {
  await db.transaction("rw", [db.texts, db.lookups, db.contexts], async () => {
    await Promise.all([
      db.texts.clear(),
      db.lookups.clear(),
      db.contexts.clear(),
    ]);
  });
}
