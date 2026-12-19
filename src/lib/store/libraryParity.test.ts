import { readFileSync } from "node:fs";
import Dexie from "dexie";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CONTEXTS,
  MAX_LOOKUPS,
  MAX_TEXT_CHARS,
  MAX_TEXTS_BYTES,
} from "@/lib/config";
import type { GuestDB } from "@/lib/db/guestDb";
import { estimateTextBytes } from "@/lib/validateLimits";
import { createGuestStore } from "./guestStore";
import type { ContextItem, LookupItem, TextItem } from "./types";

function loadEnvFile(): boolean {
  if (process.env.DATABASE_URL) return true;
  try {
    const text = readFileSync(
      new URL("../../../.env.local", import.meta.url),
      "utf8",
    );
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
    return Boolean(process.env.DATABASE_URL);
  } catch {
    return false;
  }
}

const hasDb = loadEnvFile();

const mockState = {
  userId: null as string | null,
  sessionCreatedAt: new Date(Temporal.Now.instant().epochMilliseconds),
  originAllowed: true,
};

vi.mock("@/lib/server/inboundLimit", () => ({
  allowAccountRequest: vi.fn(async () => "allow" as const),
}));

vi.mock("@/lib/server/sameOrigin", () => ({
  mutationOriginAllowed: vi.fn(() => mockState.originAllowed),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () =>
        mockState.userId
          ? {
              user: { id: mockState.userId },
              session: { createdAt: mockState.sessionCreatedAt },
            }
          : null,
      ),
    },
  },
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/realtime/libraryEvents", () => ({
  emitLibraryChange: vi.fn(async () => undefined),
}));

import { GET as getContexts } from "@/app/api/contexts/route";
import { POST as postLookup } from "@/app/api/lookups/route";
import {
  DELETE as deleteLookup,
  PATCH as patchLookup,
} from "@/app/api/lookups/[id]/route";
import { POST as postText } from "@/app/api/texts/route";
import {
  DELETE as deleteTextRoute,
  PATCH as patchText,
} from "@/app/api/texts/[id]/route";

type WriteOk<T> = { ok: true; value: T };
type WriteErr = { ok: false; code: string };
type WriteResult<T> = WriteOk<T> | WriteErr;

type LibraryDriver = {
  name: "guest" | "server";
  reset(): Promise<void>;
  createText(input: {
    id?: string;
    title: string;
    language: string;
    languageLabel: string;
    content: string;
  }): Promise<WriteResult<TextItem>>;
  updateText(
    id: string,
    patch: { title?: string; content?: string; updated_at?: number },
  ): Promise<WriteResult<TextItem>>;
  deleteText(id: string, updatedAt?: number): Promise<WriteResult<void>>;
  listTexts(): Promise<TextItem[]>;
  recordLookup(input: {
    id?: string;
    language: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: "found" | "not_found";
    chain?: string[];
  }): Promise<WriteResult<{ lookup: LookupItem; contexts: string[]; contextError?: string }>>;
  promoteLookup(
    id: string,
    next: { lemma: string | null; chain: string[] },
  ): Promise<WriteResult<{ lookup: LookupItem; promoted: boolean; contexts: string[] }>>;
  deleteLookup(id: string): Promise<void>;
  listContexts(language: string, lemma: string): Promise<string[]>;
  seedText(row: TextItem): Promise<void>;
  seedLookups(count: number): Promise<void>;
  seedContexts(count: number): Promise<void>;
};

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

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

function guestDriver(): LibraryDriver {
  let db = makeFakeGuestDb();
  let store = createGuestStore({
    getDb: () => db,
    storage: makeMemoryStorage(),
  });

  return {
    name: "guest",
    async reset() {
      db = makeFakeGuestDb();
      store = createGuestStore({
        getDb: () => db,
        storage: makeMemoryStorage(),
      });
    },
    async createText(input) {
      const result = await store.createText(input);
      return result.ok
        ? { ok: true, value: result.value }
        : { ok: false, code: result.error.code };
    },
    async updateText(id, patch) {
      const result = await store.updateText(id, patch);
      return result.ok
        ? { ok: true, value: result.value }
        : { ok: false, code: result.error.code };
    },
    async deleteText(id) {
      const result = await store.deleteText(id);
      return result.ok
        ? { ok: true, value: undefined }
        : { ok: false, code: result.error.code };
    },
    async listTexts() {
      const result = await store.listTexts();
      return result.ok ? result.value : [];
    },
    async recordLookup(input) {
      const result = await store.recordLookup(input);
      return result.ok
        ? { ok: true, value: result.value }
        : { ok: false, code: result.error.code };
    },
    async promoteLookup(id, next) {
      const result = await store.promoteLookup(id, next);
      return result.ok
        ? { ok: true, value: result.value }
        : { ok: false, code: result.error.code };
    },
    async deleteLookup(id) {
      await store.deleteLookup(id);
    },
    async listContexts(language, lemma) {
      const result = await store.listContexts(language, lemma);
      return result.ok ? result.value : [];
    },
    async seedText(row) {
      await db.texts.put(row);
    },
    async seedLookups(count) {
      for (let index = 0; index < count; index += 1) {
        await db.lookups.put({
          id: `seed-l-${index}`,
          language: "la",
          edition: "en",
          surface: `w${index}`,
          sentence: "",
          lemma: `w${index}`,
          status: "found",
          looked_up_at: 1_000 + index,
        });
      }
    },
    async seedContexts(count) {
      for (let index = 0; index < count; index += 1) {
        await db.contexts.put({
          id: `seed-c-${index}`,
          language: "la",
          lemma: `lemma-${index}`,
          sentence: `Sentence ${index}.`,
          created_at: 1_000 + index,
        });
      }
    },
  };
}

function serverDriver(adminPool: pg.Pool, userId: string): LibraryDriver {
  return {
    name: "server",
    async reset() {
      await adminPool.query(`delete from texts where user_id = $1`, [userId]);
      await adminPool.query(`delete from lookups where user_id = $1`, [userId]);
      await adminPool.query(`delete from contexts where user_id = $1`, [userId]);
      await adminPool.query(`delete from preferences where user_id = $1`, [
        userId,
      ]);
    },
    async createText(input) {
      const res = await postText(
        jsonReq("http://localhost/api/texts", "POST", input),
      );
      const body = await res.json();
      if (res.status >= 400) {
        return { ok: false, code: body.code ?? `${res.status}:${body.error}` };
      }
      return { ok: true, value: body.text };
    },
    async updateText(id, patch) {
      const res = await patchText(
        jsonReq(`http://localhost/api/texts/${id}`, "PATCH", patch),
        { params: Promise.resolve({ id }) },
      );
      const body = await res.json();
      if (res.status >= 400) {
        return { ok: false, code: body.code ?? String(res.status) };
      }
      return { ok: true, value: body.text };
    },
    async deleteText(id, updatedAt) {
      const res = await deleteTextRoute(
        jsonReq(`http://localhost/api/texts/${id}`, "DELETE", {
          updated_at: updatedAt,
        }),
        { params: Promise.resolve({ id }) },
      );
      const body = await res.json();
      if (res.status >= 400) {
        return { ok: false, code: body.code ?? String(res.status) };
      }
      return { ok: true, value: undefined };
    },
    async listTexts() {
      const rows = await adminPool.query(
        `select id, title, language, language_label, content,
                (extract(epoch from created_at) * 1000)::bigint as created_at,
                (extract(epoch from updated_at) * 1000)::bigint as updated_at
           from texts where user_id = $1
           order by created_at, id`,
        [userId],
      );
      return rows.rows.map((row) => ({
        id: row.id,
        title: row.title,
        language: row.language,
        languageLabel: row.language_label,
        content: row.content,
        created_at: Number(row.created_at),
        updated_at: Number(row.updated_at),
      }));
    },
    async recordLookup(input) {
      const res = await postLookup(
        jsonReq("http://localhost/api/lookups", "POST", input),
      );
      const body = await res.json();
      if (res.status >= 400) {
        return { ok: false, code: body.code ?? `${res.status}:${body.error}` };
      }
      return {
        ok: true,
        value: {
          lookup: body.lookup,
          contexts: body.contexts,
          ...(body.contextError ? { contextError: body.contextError } : {}),
        },
      };
    },
    async promoteLookup(id, next) {
      const res = await patchLookup(
        jsonReq(`http://localhost/api/lookups/${id}`, "PATCH", next),
        { params: Promise.resolve({ id }) },
      );
      const body = await res.json();
      if (res.status >= 400) {
        return { ok: false, code: body.code ?? String(res.status) };
      }
      return {
        ok: true,
        value: {
          lookup: body.lookup,
          promoted: body.promoted,
          contexts: body.contexts,
        },
      };
    },
    async deleteLookup(id) {
      await deleteLookup(
        jsonReq(`http://localhost/api/lookups/${id}`, "DELETE"),
        { params: Promise.resolve({ id }) },
      );
    },
    async listContexts(language, lemma) {
      const res = await getContexts(
        new Request(
          `http://localhost/api/contexts?lang=${encodeURIComponent(language)}&lemma=${encodeURIComponent(lemma)}`,
        ),
      );
      const body = await res.json();
      return body.contexts;
    },
    async seedText(row) {
      await adminPool.query(
        `insert into texts (id, user_id, title, language, language_label, content, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0), to_timestamp($8 / 1000.0))`,
        [
          row.id,
          userId,
          row.title,
          row.language,
          row.languageLabel,
          row.content,
          row.created_at,
          row.updated_at,
        ],
      );
    },
    async seedLookups(count) {
      await adminPool.query(
        `insert into lookups (id, user_id, language, edition, surface, sentence, lemma, status, looked_up_at)
         select 'seed-l-' || g, $1, 'la', 'en', 'w' || g, '', 'w' || g, 'found', now()
           from generate_series(0, $2::int - 1) as g`,
        [userId, count],
      );
      const counted = await adminPool.query(
        `select count(*)::int as n from lookups where user_id = $1`,
        [userId],
      );
      if (counted.rows[0]?.n !== count) {
        throw new Error(`seeded ${counted.rows[0]?.n} lookups, expected ${count}`);
      }
    },
    async seedContexts(count) {
      await adminPool.query(
        `insert into contexts (id, user_id, language, lemma, sentence, created_at)
         select 'seed-c-' || g, $1, 'la', 'lemma-' || g, 'Sentence ' || g || '.', now()
           from generate_series(0, $2::int - 1) as g`,
        [userId, count],
      );
      const counted = await adminPool.query(
        `select count(*)::int as n from contexts where user_id = $1`,
        [userId],
      );
      if (counted.rows[0]?.n !== count) {
        throw new Error(`seeded ${counted.rows[0]?.n} contexts, expected ${count}`);
      }
    },
  };
}

function textFields(row: TextItem) {
  return {
    id: row.id,
    title: row.title,
    language: row.language,
    languageLabel: row.languageLabel,
    content: row.content,
  };
}

async function runSharedCases(driver: LibraryDriver) {
  await driver.reset();

  const first = await driver.createText({
    id: "t-1",
    title: "Passage",
    language: "la",
    languageLabel: "Latin",
    content: "Gallia est omnis divisa.",
  });
  expect(first.ok).toBe(true);
  if (!first.ok) return;
  expect(first.value.title).toBe("Passage");

  const retry = await driver.createText({
    id: "t-1",
    title: "Other",
    language: "la",
    languageLabel: "Latin",
    content: "Other",
  });
  expect(retry.ok).toBe(true);
  if (retry.ok) expect(textFields(retry.value)).toEqual(textFields(first.value));

  const second = await driver.createText({
    id: "t-2",
    title: "Passage",
    language: "la",
    languageLabel: "Latin",
    content: "Arma virumque cano.",
  });
  expect(second.ok).toBe(true);
  if (!second.ok) return;
  expect(second.value.title).toBe("Passage 2");

  const tooLong = await driver.createText({
    id: "t-long",
    title: "Big",
    language: "en",
    languageLabel: "English",
    content: "a".repeat(MAX_TEXT_CHARS + 1),
  });
  expect(tooLong).toEqual({ ok: false, code: "text_too_long" });

  const updated = await driver.updateText("t-2", {
    title: "Passage",
    content: "Updated content",
    updated_at: second.value.updated_at,
  });
  expect(updated.ok).toBe(true);
  if (updated.ok) {
    expect(updated.value.title).toBe("Passage 2");
    expect(updated.value.content).toBe("Updated content");
  }

  const listed = await driver.listTexts();
  expect(listed.map((row) => row.id)).toEqual(["t-1", "t-2"]);

  const lookup1 = await driver.recordLookup({
    id: "l-1",
    language: "fr",
    surface: "café",
    sentence: "Un café noir.",
    lemma: "café",
    status: "found",
    chain: ["café"],
  });
  expect(lookup1.ok).toBe(true);
  if (lookup1.ok) expect(lookup1.value.contexts).toEqual(["Un café noir."]);

  const lookup2 = await driver.recordLookup({
    id: "l-2",
    language: "fr",
    surface: "cafés",
    sentence: "Un café noir.",
    lemma: "café",
    status: "found",
  });
  expect(lookup2.ok).toBe(true);

  await driver.deleteLookup("l-1");
  expect(await driver.listContexts("fr", "café")).toEqual(["Un café noir."]);
  await driver.deleteLookup("l-2");
  expect(await driver.listContexts("fr", "café")).toEqual([]);

  const miss = await driver.recordLookup({
    id: "l-miss",
    language: "la",
    surface: "rosam",
    sentence: "Rosam video.",
    lemma: null,
    status: "not_found",
  });
  expect(miss.ok).toBe(true);
  if (miss.ok) expect(miss.value.contexts).toEqual([]);

  const promoted = await driver.promoteLookup("l-miss", {
    lemma: "rosa",
    chain: ["rosam", "rosa"],
  });
  expect(promoted.ok).toBe(true);
  if (promoted.ok) {
    expect(promoted.value.promoted).toBe(true);
    expect(promoted.value.lookup.status).toBe("found");
    expect(promoted.value.lookup.lemma).toBe("rosa");
    expect(promoted.value.contexts).toEqual(["Rosam video."]);
  }
}

describe("guest and server library writes", () => {
  it("guest store follows the shared create, update, lookup, promote, and context cases", async () => {
    await runSharedCases(guestDriver());
  });

  it("guest store refuses a text that would pass the 20 MiB quota", async () => {
    const driver = guestDriver();
    await driver.reset();
    const content = "a".repeat(MAX_TEXT_CHARS);
    let used = 0;
    let index = 0;
    while (used + estimateTextBytes({
      title: `Q${index}`,
      language: "en",
      languageLabel: "English",
      content,
    }) <= MAX_TEXTS_BYTES) {
      await driver.seedText({
        id: `q-${index}`,
        title: `Q${index}`,
        language: "en",
        languageLabel: "English",
        content,
        created_at: 1_000 + index,
        updated_at: 1_000 + index,
      });
      used += estimateTextBytes({
        title: `Q${index}`,
        language: "en",
        languageLabel: "English",
        content,
      });
      index += 1;
    }
    const over = await driver.createText({
      id: "q-over",
      title: "Over",
      language: "en",
      languageLabel: "English",
      content,
    });
    expect(over).toEqual({ ok: false, code: "texts_quota" });
  });

  it("guest store refuses a lookup past the row cap", async () => {
    const driver = guestDriver();
    await driver.reset();
    await driver.seedLookups(MAX_LOOKUPS);
    const over = await driver.recordLookup({
      id: "l-over",
      language: "la",
      surface: "extra",
      sentence: "",
      lemma: "extra",
      status: "found",
    });
    expect(over).toEqual({ ok: false, code: "lookups_cap" });
  });

  it("guest store keeps a lookup when the context cap is full", async () => {
    const driver = guestDriver();
    await driver.reset();
    await driver.seedContexts(MAX_CONTEXTS);
    const recorded = await driver.recordLookup({
      id: "l-ctx",
      language: "la",
      surface: "nova",
      sentence: "Nova sententia.",
      lemma: "nova",
      status: "found",
    });
    expect(recorded.ok).toBe(true);
    if (recorded.ok) {
      expect(recorded.value.lookup.id).toBe("l-ctx");
      expect(recorded.value.contextError).toBeTruthy();
      expect(recorded.value.contexts).toEqual([]);
    }
  });

  it("guest delete ignores updated_at, and a stored title with spaces still occupies that spelling", async () => {
    const driver = guestDriver();
    await driver.reset();
    await driver.seedText({
      id: "spaced",
      title: " Poem ",
      language: "la",
      languageLabel: "Latin",
      content: "Arma.",
      created_at: 1_000,
      updated_at: 1_000,
    });
    const created = await driver.createText({
      id: "plain",
      title: "Poem",
      language: "la",
      languageLabel: "Latin",
      content: "Cano.",
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      // Guest builds the taken-title set from normalizeTitle, so " Poem "
      // counts as "Poem" and the new row becomes "Poem 2".
      expect(created.value.title).toBe("Poem 2");
    }
    const removed = await driver.deleteText("plain");
    expect(removed.ok).toBe(true);
    expect((await driver.listTexts()).map((row) => row.id)).toEqual(["spaced"]);
  });
});

describe.skipIf(!hasDb)("guest and server library writes on the server", () => {
  const testUserId = `p4-parity-${crypto.randomUUID()}`;
  let adminPool: pg.Pool;
  let driver: LibraryDriver;

  beforeAll(async () => {
    adminPool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL,
      max: 2,
    });
    await adminPool.query(
      `insert into "user" (id, name, email, email_verified, created_at, updated_at)
       values ($1, 'phase4-parity', $2, false, now(), now())`,
      [testUserId, `${testUserId}@example.test`],
    );
    driver = serverDriver(adminPool, testUserId);
  });

  afterAll(async () => {
    if (adminPool) {
      await adminPool
        .query(`delete from "user" where id = $1`, [testUserId])
        .catch(() => undefined);
      await adminPool.end();
    }
  });

  beforeEach(() => {
    mockState.userId = testUserId;
    mockState.sessionCreatedAt = new Date(
      Temporal.Now.instant().epochMilliseconds,
    );
    mockState.originAllowed = true;
  });

  it("route handlers follow the shared create, update, lookup, promote, and context cases", async () => {
    await runSharedCases(driver);
  }, 20_000);

  it("route handlers refuse a text that would pass the 20 MiB quota", async () => {
    await driver.reset();
    const content = "a".repeat(MAX_TEXT_CHARS);
    let used = 0;
    let index = 0;
    while (used + estimateTextBytes({
      title: `Q${index}`,
      language: "en",
      languageLabel: "English",
      content,
    }) <= MAX_TEXTS_BYTES) {
      await driver.seedText({
        id: `q-${index}`,
        title: `Q${index}`,
        language: "en",
        languageLabel: "English",
        content,
        created_at: 1_000 + index,
        updated_at: 1_000 + index,
      });
      used += estimateTextBytes({
        title: `Q${index}`,
        language: "en",
        languageLabel: "English",
        content,
      });
      index += 1;
    }
    const over = await driver.createText({
      id: "q-over",
      title: "Over",
      language: "en",
      languageLabel: "English",
      content,
    });
    // Guest returns texts_quota. The route maps the quota trigger to
    // HTTP 500 with no limit code.
    expect(over).toEqual({
      ok: false,
      code: "500:Could not save that item.",
    });
  }, 60_000);

  it("route handlers refuse a lookup past the row cap", async () => {
    await driver.reset();
    await driver.seedLookups(MAX_LOOKUPS);
    const over = await driver.recordLookup({
      id: "l-over",
      language: "la",
      surface: "extra",
      sentence: "",
      lemma: "extra",
      status: "found",
    });
    // Guest returns lookups_cap. The route maps the lookup-cap trigger to
    // HTTP 500 with no limit code.
    expect(over).toEqual({
      ok: false,
      code: "500:Could not save that item.",
    });
    const leftover = await adminPool.query(
      `select id from lookups where user_id = $1 and id = 'l-over'`,
      [testUserId],
    );
    expect(leftover.rows).toEqual([]);
  }, 60_000);

  it("route handlers refuse a lookup when the context cap is full", async () => {
    await driver.reset();
    await driver.seedContexts(MAX_CONTEXTS);
    const recorded = await driver.recordLookup({
      id: "l-ctx",
      language: "la",
      surface: "nova",
      sentence: "Nova sententia.",
      lemma: "nova",
      status: "found",
    });
    // Guest keeps the lookup and reports contextError. The route rolls
    // the lookup back and returns HTTP 500 with no limit code.
    expect(recorded).toEqual({
      ok: false,
      code: "500:Could not save that item.",
    });
    const leftover = await adminPool.query(
      `select id from lookups where user_id = $1 and id = 'l-ctx'`,
      [testUserId],
    );
    expect(leftover.rows).toEqual([]);
  }, 60_000);

  it("server delete requires a matching updated_at, and a stored title with spaces keeps that spelling", async () => {
    await driver.reset();
    await driver.seedText({
      id: "spaced",
      title: " Poem ",
      language: "la",
      languageLabel: "Latin",
      content: "Arma.",
      created_at: 1_000,
      updated_at: 1_000,
    });
    const created = await driver.createText({
      id: "plain",
      title: "Poem",
      language: "la",
      languageLabel: "Latin",
      content: "Cano.",
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      // The server taken-title set uses the stored spelling, so " Poem "
      // does not occupy "Poem".
      expect(created.value.title).toBe("Poem");
    }

    const missingStamp = await driver.deleteText("plain");
    expect(missingStamp.ok).toBe(false);

    const listed = await driver.listTexts();
    const plain = listed.find((row) => row.id === "plain");
    expect(plain).toBeTruthy();
    const stale = await driver.deleteText("plain", (plain?.updated_at ?? 0) - 1);
    expect(stale).toEqual({ ok: false, code: "conflict" });

    const removed = await driver.deleteText("plain", plain?.updated_at);
    expect(removed.ok).toBe(true);
    expect((await driver.listTexts()).map((row) => row.id)).toEqual(["spaced"]);
  }, 20_000);
});
