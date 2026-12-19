import Dexie from "dexie";
import { afterEach, describe, expect, it } from "vitest";
import { contextId } from "@/lib/contextId";
import {
  cleanupLegacyUserDb,
  createGuestDb,
  type GuestDB,
} from "./guestDb";

const opened: Dexie[] = [];

afterEach(async () => {
  while (opened.length > 0) {
    const db = opened.pop();
    db?.close();
  }
});

function track<T extends Dexie>(db: T): T {
  opened.push(db);
  return db;
}

async function openLegacyGuestDb(
  name: string,
  version: 1 | 5 | 6 | 7,
): Promise<Dexie> {
  const db = track(new Dexie(name));
  db.version(1).stores({
    texts: "id, language, created_at",
    lookups: "id, [language+lemma], looked_up_at, language",
    contexts: "id, [language+lemma], [language+lemma+sentence]",
    definitions: "[edition+language+headword], last_accessed_at",
  });
  if (version >= 5) {
    db.version(2).stores({
      deletions: "[kind+id]",
    });
    db.version(3).stores({
      contexts: "id, [language+lemma], [language+lemma+sentence], created_at",
    });
    db.version(4).stores({
      contexts: "id, [language+lemma], &[language+lemma+sentence]",
    });
    db.version(5).stores({
      meta: "key",
    });
  }
  if (version >= 6) {
    db.version(6).stores({
      texts: "id, language, created_at",
      lookups: "id, [language+lemma], looked_up_at, language",
      contexts: "id, [language+lemma], &[language+lemma+sentence]",
      definitions: null,
      deletions: null,
      meta: null,
    });
  }
  if (version >= 7) {
    db.version(7).stores({
      lookups:
        "id, [language+lemma], looked_up_at, language, [language+looked_up_at+id]",
    });
  }
  await db.open();
  return db;
}

async function seedLegacyRows(db: Dexie, version: 1 | 5 | 6 | 7): Promise<void> {
  await db.table("texts").put({
    id: "t1",
    title: "Aeneid",
    language: "la",
    languageLabel: "Latin",
    content: "Arma virumque cano.",
    created_at: 10,
    ...(version >= 6 ? { updated_at: 11 } : { synced_at: "" }),
  });
  await db.table("lookups").put({
    id: "l1",
    language: "la",
    edition: "en",
    surface: "arma",
    sentence: "Arma virumque cano.",
    lemma: "arma",
    status: "found",
    looked_up_at: 20,
    ...(version >= 6 ? {} : { synced_at: "" }),
  });
  await db.table("contexts").put({
    id:
      version >= 6
        ? contextId("la", "arma", "Arma virumque cano.")
        : "old-ctx",
    language: "la",
    lemma: "arma",
    sentence: "Arma virumque cano.",
    created_at: 30,
  });
  if (version === 1) {
    await db.table("contexts").put({
      id: "dup-ctx",
      language: "la",
      lemma: "arma",
      sentence: "Arma virumque cano.",
      created_at: 40,
    });
    await db.table("definitions").put({
      edition: "en",
      language: "la",
      headword: "arma",
      last_accessed_at: 1,
    });
  }
  if (version === 5) {
    await db.table("deletions").put({ kind: "text", id: "gone" });
    await db.table("meta").put({ key: "cursor", value: "1" });
  }
}

async function upgradeToCurrent(name: string): Promise<GuestDB> {
  const db = track(createGuestDb(name));
  await db.open();
  return db;
}

describe("glossamer-guest upgrades", () => {
  it("opens a fresh database on the current schema", async () => {
    const db = await upgradeToCurrent(`guest-fresh-${crypto.randomUUID()}`);
    expect(db.tables.map((table) => table.name).sort()).toEqual([
      "contexts",
      "lookups",
      "texts",
    ]);
    expect(db.verno).toBe(7);
    expect(
      db.lookups.schema.indexes.some(
        (index) => index.name === "[language+looked_up_at+id]",
      ),
    ).toBe(true);
  });

  it.each([1, 5, 6, 7] as const)(
    "upgrades a version %s database and keeps texts, lookups, and contexts",
    async (version) => {
      const name = `guest-v${version}-${crypto.randomUUID()}`;
      const legacy = await openLegacyGuestDb(name, version);
      await seedLegacyRows(legacy, version);
      legacy.close();

      const db = await upgradeToCurrent(name);
      expect(db.verno).toBe(7);
      expect(db.tables.map((table) => table.name).sort()).toEqual([
        "contexts",
        "lookups",
        "texts",
      ]);
      expect(
        db.lookups.schema.indexes.some(
          (index) => index.name === "[language+looked_up_at+id]",
        ),
      ).toBe(true);

      const text = await db.texts.get("t1");
      expect(text).toMatchObject({
        id: "t1",
        title: "Aeneid",
        language: "la",
        content: "Arma virumque cano.",
        created_at: 10,
      });
      expect(text?.updated_at).toBe(version >= 6 ? 11 : 10);
      expect(text).not.toHaveProperty("synced_at");

      const lookup = await db.lookups.get("l1");
      expect(lookup).toMatchObject({
        id: "l1",
        surface: "arma",
        lemma: "arma",
        status: "found",
      });
      expect(lookup).not.toHaveProperty("synced_at");

      const contexts = await db.contexts.toArray();
      expect(contexts).toHaveLength(1);
      expect(contexts[0]).toMatchObject({
        id: contextId("la", "arma", "Arma virumque cano."),
        language: "la",
        lemma: "arma",
        sentence: "Arma virumque cano.",
      });
    },
  );

  it("deletes a leftover glossamer-user database", async () => {
    const userId = `u-${crypto.randomUUID()}`;
    const leftover = track(new Dexie(`glossamer-user-${userId}`));
    leftover.version(1).stores({ texts: "id" });
    await leftover.open();
    leftover.close();

    await cleanupLegacyUserDb(userId);

    expect(await Dexie.exists(`glossamer-user-${userId}`)).toBe(false);
  });
});
