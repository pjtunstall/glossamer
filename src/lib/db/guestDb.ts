import Dexie, { type EntityTable } from "dexie";
import { contextId } from "@/lib/contextId";
import type { ContextItem, LookupItem, TextItem } from "@/lib/store/types";

export type GuestDB = Dexie & {
  texts: EntityTable<TextItem, "id">;
  lookups: EntityTable<LookupItem, "id">;
  contexts: EntityTable<ContextItem, "id">;
};

export const GUEST_DB_NAME = "glossamer-guest";

function keepOldestContextIds(
  rows: readonly {
    id: string;
    language: string;
    lemma: string;
    sentence: string;
    created_at: number;
  }[],
): Set<string> {
  const best = new Map<
    string,
    { id: string; created_at: number }
  >();
  for (const row of rows) {
    const key = `${row.language}\0${row.lemma}\0${row.sentence}`;
    const current = best.get(key);
    if (
      !current ||
      row.created_at < current.created_at ||
      (row.created_at === current.created_at && row.id < current.id)
    ) {
      best.set(key, { id: row.id, created_at: row.created_at });
    }
  }
  return new Set([...best.values()].map((entry) => entry.id));
}

/**
 * Create a lean Dexie handle for `glossamer-guest`.
 *
 * Versions 1–5 are preserved so browsers upgrading from the previous offline-sync
 * schema migrate cleanly without a Dexie VersionError. Version 6 drops the
 * obsolete `definitions` (moved to `glossamer-definitions`), `deletions`, and
 * `meta` tables and strips sync fields from stored guest rows. Version 7 adds
 * `[language+looked_up_at+id]` so history can load one page at a time.
 *
 * Legacy support: versions 1–5 exist for a browser that still has earlier
 * guest data. A reader of the current app can skip those version blocks.
 */
export function createGuestDb(name = GUEST_DB_NAME): GuestDB {
  const db = new Dexie(name) as GuestDB;

  db.version(1).stores({
    texts: "id, language, created_at",
    lookups: "id, [language+lemma], looked_up_at, language",
    contexts: "id, [language+lemma], [language+lemma+sentence]",
    definitions: "[edition+language+headword], last_accessed_at",
  });

  db.version(2).stores({
    deletions: "[kind+id]",
  });

  db.version(3)
    .stores({
      contexts: "id, [language+lemma], [language+lemma+sentence], created_at",
    })
    .upgrade(async (tx) => {
      const table = tx.table("contexts");
      const rows = (await table.toArray()) as {
        id: string;
        language: string;
        lemma: string;
        sentence: string;
        created_at: number;
      }[];
      const keep = keepOldestContextIds(rows);
      for (const row of rows) {
        if (!keep.has(row.id)) await table.delete(row.id);
      }
    });

  db.version(4).stores({
    contexts: "id, [language+lemma], &[language+lemma+sentence]",
  });

  db.version(5).stores({
    meta: "key",
  });

  db.version(6)
    .stores({
      texts: "id, language, created_at",
      lookups: "id, [language+lemma], looked_up_at, language",
      contexts: "id, [language+lemma], &[language+lemma+sentence]",
      definitions: null,
      deletions: null,
      meta: null,
    })
    .upgrade(async (tx) => {
      const textsTable = tx.table("texts");
      for (const raw of (await textsTable.toArray()) as Record<
        string,
        unknown
      >[]) {
        const createdAt =
          typeof raw.created_at === "number"
            ? raw.created_at
            : Temporal.Now.instant().epochMilliseconds;
        const updatedAt =
          typeof raw.updated_at === "number" ? raw.updated_at : createdAt;
        const clean: TextItem = {
          id: String(raw.id),
          title: String(raw.title ?? ""),
          language: String(raw.language ?? ""),
          languageLabel: String(raw.languageLabel ?? raw.language ?? ""),
          content: String(raw.content ?? ""),
          created_at: createdAt,
          updated_at: updatedAt,
        };
        await textsTable.put(clean);
      }

      const lookupsTable = tx.table("lookups");
      for (const raw of (await lookupsTable.toArray()) as Record<
        string,
        unknown
      >[]) {
        const chain = Array.isArray(raw.chain)
          ? raw.chain.filter((item): item is string => typeof item === "string")
          : [];
        const clean: LookupItem = {
          id: String(raw.id),
          language: String(raw.language ?? ""),
          edition: String(raw.edition ?? "en"),
          surface: String(raw.surface ?? ""),
          sentence: String(raw.sentence ?? ""),
          lemma: typeof raw.lemma === "string" ? raw.lemma : null,
          status: raw.status === "not_found" ? "not_found" : "found",
          looked_up_at:
            typeof raw.looked_up_at === "number"
              ? raw.looked_up_at
              : Temporal.Now.instant().epochMilliseconds,
          ...(chain.length > 0 ? { chain } : {}),
        };
        await lookupsTable.put(clean);
      }

      const contextsTable = tx.table("contexts");
      const rawContexts = (await contextsTable.toArray()) as Record<
        string,
        unknown
      >[];
      await contextsTable.clear();
      const seenIds = new Set<string>();
      for (const raw of rawContexts) {
        const language = String(raw.language ?? "");
        const lemma = String(raw.lemma ?? "");
        const sentence = String(raw.sentence ?? "");
        const id = contextId(language, lemma, sentence);
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        const clean: ContextItem = {
          id,
          language,
          lemma,
          sentence,
          created_at:
            typeof raw.created_at === "number"
              ? raw.created_at
              : Temporal.Now.instant().epochMilliseconds,
        };
        await contextsTable.put(clean);
      }
    });

  db.version(7).stores({
    lookups:
      "id, [language+lemma], looked_up_at, language, [language+looked_up_at+id]",
  });

  return db;
}

let guestDbInstance: GuestDB | null = null;

/** Guest IndexedDB (`glossamer-guest`), holding only local guest texts, lookups, and contexts. */
export function getLeanGuestDb(): GuestDB {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this environment.");
  }
  if (!guestDbInstance) guestDbInstance = createGuestDb();
  return guestDbInstance;
}

/**
 * Best-effort cleanup of a retired per-user mirror database (`glossamer-user-{id}`)
 * left behind from the earlier offline-sync architecture.
 *
 * Legacy support: this deletes leftover data from an earlier signed-in version.
 * A reader of the current app can skip this function.
 */
export async function cleanupLegacyUserDb(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined" || !userId) return;
  try {
    await Dexie.delete(`glossamer-user-${userId}`);
  } catch {
    // Best-effort cleanup; ignore errors.
  }
}
