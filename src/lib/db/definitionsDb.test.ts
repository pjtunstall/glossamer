import { describe, expect, it } from "vitest";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";
import {
  clearCachedDefinitions,
  getCachedDefinition,
  putCachedDefinition,
  type CachedDefinitionRow,
  type DefinitionsTableLike,
} from "./definitionsDb";

function makeFakeDefinitionsTable(): DefinitionsTableLike & {
  size: () => number;
} {
  const map = new Map<string, CachedDefinitionRow>();
  const toKey = (k: [string, string, string]) => k.join("\0");
  return {
    size: () => map.size,
    async get(key) {
      const row = map.get(toKey(key));
      return row ? structuredClone(row) : undefined;
    },
    async put(row) {
      map.set(toKey([row.edition, row.language, row.headword]), structuredClone(row));
    },
    async update(key, changes) {
      const k = toKey(key);
      const current = map.get(k);
      if (current) map.set(k, { ...current, ...changes });
    },
    async delete(key) {
      map.delete(toKey(key));
    },
    async clear() {
      map.clear();
    },
    orderBy() {
      return {
        async toArray() {
          return [...map.values()]
            .sort((a, b) => a.last_accessed_at - b.last_accessed_at)
            .map((r) => structuredClone(r));
        },
      };
    },
  };
}

function makeEntry(word: string, gloss: string): TrimmedWordResponse {
  return {
    word,
    edition: "en",
    entries: [
      {
        pos: "noun",
        sounds: [],
        forms: [],
        senses: [{ glosses: [gloss] }],
      },
    ],
  };
}

describe("definitionsDb shared cache", () => {
  it("stores under both canonical word and requested headword and invalidates old schema versions", async () => {
    const table = makeFakeDefinitionsTable();
    const entry = makeEntry("rosa", "rose");

    await putCachedDefinition("la", entry, "rosam", { table, now: 100 });
    expect(await getCachedDefinition("la", "rosa", table)).toEqual(entry);
    expect(await getCachedDefinition("la", "rosam", table)).toEqual(entry);

    // Simulate stale schema version.
    await table.update(["en", "la", "rosa"], { schema_version: 0 });
    expect(await getCachedDefinition("la", "rosa", table)).toBeNull();
  });

  it("evicts least-recently-used definitions when over maxBytes", async () => {
    const table = makeFakeDefinitionsTable();
    const e1 = makeEntry("first", "x".repeat(200));
    const e2 = makeEntry("second", "y".repeat(200));
    const e3 = makeEntry("third", "z".repeat(200));
    const singleSize = JSON.stringify(e1).length * 2;

    // Capacity fits ~2 entries, not 3.
    const maxBytes = singleSize * 2 + 50;

    await putCachedDefinition("en", e1, undefined, { table, maxBytes, now: 100 });
    await putCachedDefinition("en", e2, undefined, { table, maxBytes, now: 200 });
    await putCachedDefinition("en", e3, undefined, { table, maxBytes, now: 300 });

    expect(await getCachedDefinition("en", "first", table)).toBeNull();
    expect(await getCachedDefinition("en", "second", table)).toEqual(e2);
    expect(await getCachedDefinition("en", "third", table)).toEqual(e3);

    await clearCachedDefinitions(table);
    expect(table.size()).toBe(0);
  });
});
