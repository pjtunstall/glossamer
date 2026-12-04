import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { LOOKUP_PAGE_SIZE, MAX_TEXT_CHARS } from "@/lib/config";
import type { GuestDB } from "@/lib/db/guestDb";
import {
  clearGuestData,
  createGuestStore,
  hasGuestData,
  readGuestSnapshot,
} from "./guestStore";
import type { ContextItem, LookupItem, TextItem } from "./types";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function compareBound(left: unknown[], right: unknown[]): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const cmp = compareKeyPart(left[index], right[index]);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

function compareKeyPart(left: unknown, right: unknown): number {
  if (left === right) return 0;
  if (left === Dexie.minKey || right === Dexie.maxKey) return -1;
  if (left === Dexie.maxKey || right === Dexie.minKey) return 1;
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "string" && typeof right === "string") {
    if (left < right) return -1;
    if (left > right) return 1;
  }
  return 0;
}

function makeFakeTable<T extends { id: string }>(
  indexGetter?: (row: T, index: string) => unknown,
) {
  const rows = new Map<string, T>();
  return {
    async get(id: string) {
      const row = rows.get(id);
      return row ? structuredClone(row) : undefined;
    },
    async put(row: T) {
      rows.set(row.id, structuredClone(row));
      return row.id;
    },
    async bulkPut(items: T[]) {
      for (const item of items) rows.set(item.id, structuredClone(item));
    },
    async delete(id: string) {
      rows.delete(id);
    },
    async clear() {
      rows.clear();
    },
    async count() {
      return rows.size;
    },
    async toArray() {
      return [...rows.values()].map((r) => structuredClone(r));
    },
    where(index: string) {
      return {
        equals(target: unknown) {
          return {
            async toArray() {
              const out: T[] = [];
              for (const row of rows.values()) {
                const val = indexGetter?.(row, index);
                if (Array.isArray(target) && Array.isArray(val)) {
                  if (
                    target.length === val.length &&
                    target.every((item, idx) => item === val[idx])
                  ) {
                    out.push(structuredClone(row));
                  }
                } else if (val === target) {
                  out.push(structuredClone(row));
                }
              }
              return out;
            },
          };
        },
        between(
          lower: unknown[],
          upper: unknown[],
          includeLower = true,
          includeUpper = true,
        ) {
          const matched: T[] = [];
          for (const row of rows.values()) {
            const key = indexGetter?.(row, index);
            if (!Array.isArray(key)) continue;
            const aboveLower = compareBound(key, lower);
            const belowUpper = compareBound(upper, key);
            if (aboveLower < 0 || (aboveLower === 0 && !includeLower)) continue;
            if (belowUpper < 0 || (belowUpper === 0 && !includeUpper)) continue;
            matched.push(structuredClone(row));
          }
          matched.sort((a, b) => {
            const left = indexGetter?.(a, index);
            const right = indexGetter?.(b, index);
            if (!Array.isArray(left) || !Array.isArray(right)) return 0;
            return compareBound(left, right);
          });
          let reversed = false;
          let limit: number | null = null;
          const query = {
            reverse() {
              reversed = true;
              return query;
            },
            limit(count: number) {
              limit = count;
              return query;
            },
            async toArray() {
              const ordered = reversed ? [...matched].reverse() : matched;
              return limit === null ? ordered : ordered.slice(0, limit);
            },
          };
          return query;
        },
      };
    },
  };
}

function makeFakeGuestDb(): GuestDB {
  const texts = makeFakeTable<TextItem>();
  const lookups = makeFakeTable<LookupItem>((row, index) => {
    if (index === "language") return row.language;
    if (index === "[language+lemma]") return [row.language, row.lemma];
    if (index === "[language+looked_up_at+id]") {
      return [row.language, row.looked_up_at, row.id];
    }
    return undefined;
  });
  const contexts = makeFakeTable<ContextItem>((row, index) => {
    if (index === "[language+lemma]") return [row.language, row.lemma];
    return undefined;
  });
  return {
    texts,
    lookups,
    contexts,
    async transaction(
      _mode: string,
      _tables: unknown,
      callback: () => Promise<unknown>,
    ) {
      return callback();
    },
  } as unknown as GuestDB;
}

describe("createGuestStore", () => {
  it("handles texts CRUD, unique titles, idempotency, and per-text length cap", async () => {
    const db = makeFakeGuestDb();
    const storage = makeMemoryStorage();
    const store = createGuestStore({ getDb: () => db, storage });

    expect(await hasGuestData(db)).toBe(false);

    const t1 = await store.createText({
      id: "t-1",
      title: "Passage",
      language: "la",
      languageLabel: "Latin",
      content: "Gallia est omnis divisa.",
    });
    expect(t1.ok).toBe(true);
    if (!t1.ok) return;
    expect(t1.value.title).toBe("Passage");

    // Idempotent create with same id returns existing row.
    const dup = await store.createText({
      id: "t-1",
      title: "Other",
      language: "la",
      languageLabel: "Latin",
      content: "Other",
    });
    expect(dup.ok).toBe(true);
    if (dup.ok) expect(dup.value.title).toBe("Passage");

    const t2 = await store.createText({
      title: "Passage",
      language: "la",
      languageLabel: "Latin",
      content: "Arma virumque cano.",
    });
    expect(t2.ok).toBe(true);
    if (!t2.ok) return;
    expect(t2.value.title).toBe("Passage 2");

    const tooLong = await store.createText({
      title: "Big",
      language: "en",
      languageLabel: "English",
      content: "a".repeat(MAX_TEXT_CHARS + 1),
    });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error.code).toBe("text_too_long");

    const updated = await store.updateText(t2.value.id, {
      title: "Passage",
      content: "Updated content",
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value.title).toBe("Passage 2");
      expect(updated.value.content).toBe("Updated content");
    }

    expect(await hasGuestData(db)).toBe(true);
    await store.deleteText(t2.value.id);
    const listed = await store.listTexts();
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value.map((r) => r.id)).toEqual(["t-1"]);
  });

  it("handles lookups, NFC contexts, promotion, and orphan-aware deletion", async () => {
    const db = makeFakeGuestDb();
    const store = createGuestStore({
      getDb: () => db,
      storage: makeMemoryStorage(),
    });

    const r1 = await store.recordLookup({
      id: "l-1",
      language: "fr",
      surface: "caf\u00e9",
      sentence: "Un caf\u00e9 noir.",
      lemma: "caf\u00e9",
      status: "found",
      chain: ["caf\u00e9"],
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.value.contexts).toEqual(["Un caf\u00e9 noir."]);

    const r2 = await store.recordLookup({
      id: "l-2",
      language: "fr",
      surface: "caf\u00e9s",
      sentence: "Un caf\u00e9 noir.",
      lemma: "caf\u00e9",
      status: "found",
    });
    expect(r2.ok).toBe(true);

    // Deleting first lookup keeps shared context.
    await store.deleteLookup("l-1");
    const c1 = await store.listContexts("fr", "caf\u00e9");
    expect(c1.ok && c1.value).toEqual(["Un caf\u00e9 noir."]);

    // Deleting last lookup removes orphaned context.
    await store.deleteLookup("l-2");
    const c2 = await store.listContexts("fr", "caf\u00e9");
    expect(c2.ok && c2.value).toEqual([]);

    // Promote not_found -> found.
    await store.recordLookup({
      id: "l-miss",
      language: "la",
      surface: "rosam",
      sentence: "Rosam video.",
      lemma: null,
      status: "not_found",
    });
    const promoted = await store.promoteLookup("l-miss", {
      lemma: "rosa",
      chain: ["rosam", "rosa"],
    });
    expect(promoted.ok).toBe(true);
    if (promoted.ok) {
      expect(promoted.value.promoted).toBe(true);
      expect(promoted.value.lookup.status).toBe("found");
      expect(promoted.value.contexts).toEqual(["Rosam video."]);
    }
  });

  it("exports, imports, snapshots, and clears guest data cleanly without sync metadata", async () => {
    const db = makeFakeGuestDb();
    const storage = makeMemoryStorage();
    const store = createGuestStore({ getDb: () => db, storage });

    await store.savePreferences({ language: "la", languageLabel: "Latin", palette: "ash" });
    await store.createText({
      id: "t-a",
      title: "A",
      language: "la",
      languageLabel: "Latin",
      content: "Salve.",
    });

    const exported = await store.exportData();
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.value.version).toBe(1);
    expect(exported.value.preferences?.palette).toBe("ash");
    expect("synced_at" in exported.value.texts[0]!).toBe(false);

    const snap = await readGuestSnapshot(db);
    expect(snap.texts).toHaveLength(1);

    await clearGuestData(db);
    expect(await hasGuestData(db)).toBe(false);

    const imp = await store.importData(exported.value);
    expect(imp.ok).toBe(true);
    if (imp.ok) {
      expect(imp.value.counts).toEqual({ texts: 1, lookups: 0, contexts: 0 });
    }
    expect(await hasGuestData(db)).toBe(true);
  });

  it("pages lookup history newest first and leaves the next page after the cursor", async () => {
    const db = makeFakeGuestDb();
    const store = createGuestStore({
      getDb: () => db,
      storage: makeMemoryStorage(),
    });

    for (let index = 0; index < LOOKUP_PAGE_SIZE + 1; index += 1) {
      await db.lookups.put({
        id: `row-${index}`,
        language: "la",
        edition: "en",
        surface: `word-${index}`,
        sentence: "",
        lemma: `word-${index}`,
        status: "found",
        looked_up_at: 1_000 + index,
      });
    }
    await db.lookups.put({
      id: "other-lang",
      language: "grc",
      edition: "en",
      surface: "logos",
      sentence: "",
      lemma: "logos",
      status: "found",
      looked_up_at: 9_000,
    });

    const first = await store.listLookups("la");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.lookups).toHaveLength(LOOKUP_PAGE_SIZE);
    expect(first.value.lookups[0]?.id).toBe(`row-${LOOKUP_PAGE_SIZE}`);
    expect(first.value.lookups.at(-1)?.id).toBe("row-1");
    expect(first.value.next).toEqual({
      looked_up_at: 1_001,
      id: "row-1",
    });

    const second = await store.listLookups("la", first.value.next);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.lookups.map((row) => row.id)).toEqual(["row-0"]);
    expect(second.value.next).toBeNull();
  });
});
