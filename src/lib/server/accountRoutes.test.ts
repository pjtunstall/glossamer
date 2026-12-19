import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_TEXT_CHARS } from "@/lib/config";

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

import { GET as getBootstrap } from "@/app/api/bootstrap/route";
import { GET as getContexts } from "@/app/api/contexts/route";
import {
  GET as getLookups,
  POST as postLookup,
} from "@/app/api/lookups/route";
import {
  DELETE as deleteLookup,
  PATCH as patchLookup,
} from "@/app/api/lookups/[id]/route";
import {
  GET as getPreferences,
  PUT as putPreferences,
} from "@/app/api/preferences/route";
import { GET as getTexts, POST as postText } from "@/app/api/texts/route";
import {
  DELETE as deleteText,
  PATCH as patchText,
} from "@/app/api/texts/[id]/route";
import { DELETE as deleteAccountData } from "@/app/api/account/data/route";
import { GET as getAccountExport } from "@/app/api/account/export/route";
import { POST as postAccountImport } from "@/app/api/account/import/route";
import { POST as postAccountBring } from "@/app/api/account/bring/route";

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe.skipIf(!hasDb)("Phase 2 direct server CRUD & account routes", () => {
  const testUserId = `p2-route-${crypto.randomUUID()}`;
  let adminPool: pg.Pool;

  beforeAll(async () => {
    adminPool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL,
      max: 2,
    });
    await adminPool.query(
      `insert into "user" (id, name, email, email_verified, created_at, updated_at)
       values ($1, 'phase2-test', $2, false, now(), now())`,
      [testUserId, `${testUserId}@example.test`],
    );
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

  it("rejects unauthenticated requests with 401 and cross-origin mutations with 403", async () => {
    mockState.userId = null;
    const unauth = await getBootstrap(new Request("http://localhost/api/bootstrap"));
    expect(unauth.status).toBe(401);

    mockState.userId = testUserId;
    mockState.originAllowed = false;
    const crossOrigin = await postText(
      jsonReq("http://localhost/api/texts", "POST", {
        title: "Nope",
        language: "en",
        content: "hi",
      }),
    );
    expect(crossOrigin.status).toBe(403);
  });

  it("handles texts CRUD, title disambiguation, idempotent POST retry, and length validation", async () => {
    const bootEmpty = await getBootstrap(
      new Request("http://localhost/api/bootstrap"),
    );
    expect(bootEmpty.status).toBe(200);
    expect(await bootEmpty.json()).toEqual({ preferences: null, texts: [] });

    const textId = crypto.randomUUID();
    const create1 = await postText(
      jsonReq("http://localhost/api/texts", "POST", {
        id: textId,
        title: "Poem",
        language: "la",
        languageLabel: "Latin",
        content: "Arma virumque cano.",
      }),
    );
    expect(create1.status).toBe(201);
    const created1 = (await create1.json()).text;
    expect(created1.id).toBe(textId);
    expect(created1.title).toBe("Poem");

    // Idempotent retry with same id returns 200 and existing row.
    const retry = await postText(
      jsonReq("http://localhost/api/texts", "POST", {
        id: textId,
        title: "Poem",
        language: "la",
        languageLabel: "Latin",
        content: "Arma virumque cano.",
      }),
    );
    expect(retry.status).toBe(200);
    expect((await retry.json()).text.id).toBe(textId);

    // Second text with same desired title gets disambiguated.
    const create2 = await postText(
      jsonReq("http://localhost/api/texts", "POST", {
        title: "Poem",
        language: "la",
        languageLabel: "Latin",
        content: "Second poem.",
      }),
    );
    expect(create2.status).toBe(201);
    const created2 = (await create2.json()).text;
    expect(created2.title).toBe("Poem 2");

    // Oversized text is rejected with 400.
    const tooLong = await postText(
      jsonReq("http://localhost/api/texts", "POST", {
        title: "Huge",
        language: "en",
        content: "a".repeat(MAX_TEXT_CHARS + 1),
      }),
    );
    expect(tooLong.status).toBe(400);
    expect((await tooLong.json()).code).toBe("text_too_long");

    // PATCH updates in place and keeps self title allowed while colliding with other title disambiguates.
    const patchRes = await patchText(
      jsonReq(`http://localhost/api/texts/${created2.id}`, "PATCH", {
        title: "Poem",
        content: "Updated second poem.",
        updated_at: created2.updated_at,
      }),
      { params: Promise.resolve({ id: created2.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()).text;
    expect(patched.title).toBe("Poem 2");
    expect(patched.content).toBe("Updated second poem.");

    const missingPatch = await patchText(
      jsonReq("http://localhost/api/texts/does-not-exist", "PATCH", {
        title: "Missing",
        updated_at: 0,
      }),
      { params: Promise.resolve({ id: "does-not-exist" }) },
    );
    expect(missingPatch.status).toBe(404);

    // GET /api/texts lists both texts in created_at order.
    const listRes = await getTexts(new Request("http://localhost/api/texts"));
    expect(listRes.status).toBe(200);
    expect((await listRes.json()).texts.map((t: { id: string }) => t.id)).toEqual([
      textId,
      created2.id,
    ]);

    // DELETE is idempotent.
    const del1 = await deleteText(
      jsonReq(`http://localhost/api/texts/${created2.id}`, "DELETE", {
        updated_at: patched.updated_at,
      }),
      { params: Promise.resolve({ id: created2.id }) },
    );
    expect(del1.status).toBe(200);
    const del2 = await deleteText(
      jsonReq(`http://localhost/api/texts/${created2.id}`, "DELETE", {
        updated_at: patched.updated_at,
      }),
      { params: Promise.resolve({ id: created2.id }) },
    );
    expect(del2.status).toBe(200);
  }, 20_000);

  it("refuses a text write based on an older updated_at", async () => {
    const id = crypto.randomUUID();
    const created = await postText(
      jsonReq("http://localhost/api/texts", "POST", {
        id,
        title: "Version",
        language: "en",
        content: "first",
      }),
    );
    expect(created.status).toBe(201);
    const text = (await created.json()).text as { updated_at: number; content: string };

    const stale = await patchText(
      jsonReq(`http://localhost/api/texts/${id}`, "PATCH", {
        content: "stale",
        updated_at: text.updated_at - 1,
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(stale.status).toBe(409);
    const conflict = await stale.json();
    expect(conflict.code).toBe("conflict");
    expect(conflict.text.content).toBe("first");

    const saved = await patchText(
      jsonReq(`http://localhost/api/texts/${id}`, "PATCH", {
        content: "second",
        updated_at: text.updated_at,
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(saved.status).toBe(200);
    const next = (await saved.json()).text as { updated_at: number; content: string };
    expect(next.content).toBe("second");
    expect(next.updated_at).not.toBe(text.updated_at);

    const staleDelete = await deleteText(
      jsonReq(`http://localhost/api/texts/${id}`, "DELETE", {
        updated_at: text.updated_at,
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(staleDelete.status).toBe(409);

    const removed = await deleteText(
      jsonReq(`http://localhost/api/texts/${id}`, "DELETE", {
        updated_at: next.updated_at,
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(removed.status).toBe(200);
  }, 20_000);

  it("handles lookups POST (idempotent + context), promotion PATCH, and orphan-aware DELETE", async () => {
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();
    const idMiss = crypto.randomUUID();

    // POST found lookup creates context and returns it.
    const res1 = await postLookup(
      jsonReq("http://localhost/api/lookups", "POST", {
        id: id1,
        language: "la",
        surface: "cano",
        sentence: "Arma virumque cano.",
        lemma: "cano",
        status: "found",
        chain: ["cano"],
      }),
    );
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.lookup.id).toBe(id1);
    expect(body1.contexts).toEqual(["Arma virumque cano."]);

    // Idempotent retry with same id returns 200 without duplicating lookup or context.
    const retry1 = await postLookup(
      jsonReq("http://localhost/api/lookups", "POST", {
        id: id1,
        language: "la",
        surface: "cano",
        sentence: "Arma virumque cano.",
        lemma: "cano",
        status: "found",
        chain: ["cano"],
      }),
    );
    expect(retry1.status).toBe(200);
    expect((await retry1.json()).contexts).toEqual(["Arma virumque cano."]);

    // Second lookup referencing the exact same (lang, lemma, sentence).
    const res2 = await postLookup(
      jsonReq("http://localhost/api/lookups", "POST", {
        id: id2,
        language: "la",
        surface: "canis",
        sentence: "Arma virumque cano.",
        lemma: "cano",
        status: "found",
        chain: ["canis", "cano"],
      }),
    );
    expect(res2.status).toBe(201);

    // Deleting first lookup keeps the shared context sentence!
    await deleteLookup(
      jsonReq(`http://localhost/api/lookups/${id1}`, "DELETE"),
      { params: Promise.resolve({ id: id1 }) },
    );
    const ctxAfterFirst = await getContexts(
      new Request("http://localhost/api/contexts?lang=la&lemma=cano"),
    );
    expect((await ctxAfterFirst.json()).contexts).toEqual([
      "Arma virumque cano.",
    ]);

    // Deleting second (last) lookup removes the now-orphaned context sentence!
    await deleteLookup(
      jsonReq(`http://localhost/api/lookups/${id2}`, "DELETE"),
      { params: Promise.resolve({ id: id2 }) },
    );
    const ctxAfterLast = await getContexts(
      new Request("http://localhost/api/contexts?lang=la&lemma=cano"),
    );
    expect((await ctxAfterLast.json()).contexts).toEqual([]);

    // Create not_found lookup, then promote via PATCH.
    const missRes = await postLookup(
      jsonReq("http://localhost/api/lookups", "POST", {
        id: idMiss,
        language: "la",
        surface: "rosam",
        sentence: "Rosam video.",
        lemma: null,
        status: "not_found",
      }),
    );
    expect(missRes.status).toBe(201);
    expect((await missRes.json()).contexts).toEqual([]);

    const promote1 = await patchLookup(
      jsonReq(`http://localhost/api/lookups/${idMiss}`, "PATCH", {
        lemma: "rosa",
        chain: ["rosam", "rosa"],
      }),
      { params: Promise.resolve({ id: idMiss }) },
    );
    expect(promote1.status).toBe(200);
    const promotedBody = await promote1.json();
    expect(promotedBody.promoted).toBe(true);
    expect(promotedBody.lookup.status).toBe("found");
    expect(promotedBody.lookup.lemma).toBe("rosa");
    expect(promotedBody.contexts).toEqual(["Rosam video."]);

    // Repeat PATCH is idempotent (`promoted: false`).
    const promote2 = await patchLookup(
      jsonReq(`http://localhost/api/lookups/${idMiss}`, "PATCH", {
        lemma: "rosa",
        chain: ["rosam", "rosa"],
      }),
      { params: Promise.resolve({ id: idMiss }) },
    );
    expect(promote2.status).toBe(200);
    expect((await promote2.json()).promoted).toBe(false);

    const listLa = await getLookups(
      new Request("http://localhost/api/lookups?lang=la"),
    );
    const listBody = await listLa.json();
    expect(listBody.lookups).toHaveLength(1);
    expect(listBody.next).toBeNull();
  }, 20_000);

  it("pages lookup history by looked_up_at and id", async () => {
    const created: { id: string; looked_up_at: number }[] = [
      { id: "lookup-c", looked_up_at: 3000 },
      { id: "lookup-b", looked_up_at: 2000 },
      { id: "lookup-a", looked_up_at: 2000 },
    ];
    for (const row of created) {
      const res = await postLookup(
        jsonReq("http://localhost/api/lookups", "POST", {
          id: row.id,
          language: "x-page",
          surface: row.id,
          sentence: "",
          lemma: row.id,
          status: "found",
          looked_up_at: row.looked_up_at,
        }),
      );
      expect(res.status).toBe(201);
    }
    await postLookup(
      jsonReq("http://localhost/api/lookups", "POST", {
        id: "lookup-grc",
        language: "grc",
        surface: "logos",
        sentence: "",
        lemma: "logos",
        status: "found",
        looked_up_at: 9000,
      }),
    );

    const first = await getLookups(
      new Request("http://localhost/api/lookups?lang=x-page"),
    );
    const firstBody = await first.json();
    expect(firstBody.lookups.map((row: { id: string }) => row.id)).toEqual([
      "lookup-c",
      "lookup-b",
      "lookup-a",
    ]);
    expect(firstBody.next).toBeNull();

    const older = await getLookups(
      new Request(
        "http://localhost/api/lookups?lang=x-page&before=2000&before_id=lookup-b",
      ),
    );
    const olderBody = await older.json();
    expect(olderBody.lookups.map((row: { id: string }) => row.id)).toEqual([
      "lookup-a",
    ]);
    expect(olderBody.next).toBeNull();

    const bad = await getLookups(
      new Request("http://localhost/api/lookups?lang=x-page&before=2000"),
    );
    expect(bad.status).toBe(400);
  }, 20_000);

  it("returns the preferences row written by PUT", async () => {
    const empty = await getPreferences(
      new Request("http://localhost/api/preferences"),
    );
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ preferences: null });

    const saved = await putPreferences(
      jsonReq("http://localhost/api/preferences", "PUT", {
        language: "grc",
        languageLabel: "Ancient Greek",
        highlighting: false,
        palette: "ash",
      }),
    );
    expect(saved.status).toBe(200);
    const written = (await saved.json()).preferences;

    const read = await getPreferences(
      new Request("http://localhost/api/preferences"),
    );
    expect(read.status).toBe(200);
    expect((await read.json()).preferences).toEqual(written);
    expect(written).toEqual({
      language: "grc",
      languageLabel: "Ancient Greek",
      highlighting: false,
      palette: "ash",
    });
  }, 20_000);

  it("handles preferences PUT, bring, export/import round-trip, and recent-session data delete", async () => {
    // PUT preferences (full, then a partial update).
    const pref1 = await putPreferences(
      jsonReq("http://localhost/api/preferences", "PUT", {
        language: "la",
        languageLabel: "Latin",
        highlighting: true,
        palette: "ash",
      }),
    );
    expect(pref1.status).toBe(200);
    expect((await pref1.json()).preferences).toEqual({
      language: "la",
      languageLabel: "Latin",
      highlighting: true,
      palette: "ash",
    });

    const pref2 = await putPreferences(
      jsonReq("http://localhost/api/preferences", "PUT", {
        highlighting: false,
      }),
    );
    expect((await pref2.json()).preferences).toEqual({
      language: "la",
      languageLabel: "Latin",
      highlighting: false,
      palette: "ash",
    });

    const guestLibrary = {
      texts: [
        {
          id: "guest-text-1",
          title: "Poem",
          language: "grc",
          languageLabel: "Ancient Greek",
          content: "μῆνιν ἄειδε θεά",
          created_at: 1000,
        },
      ],
      lookups: [
        {
          id: "guest-lookup-1",
          language: "grc",
          surface: "μῆνιν",
          sentence: "μῆνιν ἄειδε θεά",
          lemma: "μῆνις",
          status: "found",
          looked_up_at: 2000,
        },
      ],
      contexts: [
        {
          id: "guest-ctx-1",
          language: "grc",
          lemma: "μῆνις",
          sentence: "μῆνιν ἄειδε θεά",
          created_at: 2000,
        },
      ],
    };

    // This user already has library rows, so bring refuses and leaves them.
    const refused = await postAccountBring(
      jsonReq("http://localhost/api/account/bring", "POST", guestLibrary),
    );
    expect(refused.status).toBe(400);
    expect((await refused.json()).code).toBe("account_not_empty");

    // An empty account receives the guest rows with their original ids and title.
    const bringUserId = `p2-bring-${crypto.randomUUID()}`;
    await adminPool.query(
      `insert into "user" (id, name, email, email_verified, created_at, updated_at)
       values ($1, 'phase2-bring', $2, false, now(), now())`,
      [bringUserId, `${bringUserId}@example.test`],
    );
    try {
      mockState.userId = bringUserId;
      const brought = await postAccountBring(
        jsonReq("http://localhost/api/account/bring", "POST", guestLibrary),
      );
      expect(brought.status).toBe(200);
      const bringBody = await brought.json();
      expect(bringBody.ok).toBe(true);
      expect(bringBody.counts).toEqual({ texts: 1, lookups: 1, contexts: 1 });

      const broughtBoot = await getBootstrap(
        new Request("http://localhost/api/bootstrap"),
      );
      const broughtTexts = (await broughtBoot.json()).texts;
      expect(broughtTexts).toHaveLength(1);
      expect(broughtTexts[0].id).toBe("guest-text-1");
      expect(broughtTexts[0].title).toBe("Poem");

      const again = await postAccountBring(
        jsonReq("http://localhost/api/account/bring", "POST", guestLibrary),
      );
      expect(again.status).toBe(400);
      expect((await again.json()).code).toBe("account_not_empty");
    } finally {
      mockState.userId = testUserId;
      await adminPool.query(`delete from "user" where id = $1`, [bringUserId]);
    }

    // GET /api/account/export produces a valid v1 export payload.
    const exportRes = await getAccountExport(
      new Request("http://localhost/api/account/export"),
    );
    expect(exportRes.status).toBe(200);
    const exported = await exportRes.json();
    expect(exported.version).toBe(1);
    expect(exported.preferences.palette).toBe("ash");
    expect(exported.texts.length).toBeGreaterThanOrEqual(1);
    expect(exported.lookups.length).toBeGreaterThanOrEqual(2);
    expect(exported.contexts.length).toBeGreaterThanOrEqual(1);

    // POST /api/account/import replaces account data atomically.
    const importRes = await postAccountImport(
      jsonReq("http://localhost/api/account/import", "POST", {
        version: 1,
        exported_at: Temporal.Now.instant().toString(),
        preferences: {
          language: "fr",
          languageLabel: "French",
          highlighting: true,
          palette: "sand",
        },
        texts: [
          {
            id: "imp-t1",
            title: "Imported",
            language: "fr",
            languageLabel: "French",
            content: "Bonjour le monde.",
            created_at: 3000,
          },
        ],
        lookups: [],
        contexts: [],
      }),
    );
    expect(importRes.status).toBe(200);
    const importBody = await importRes.json();
    expect(importBody.ok).toBe(true);
    expect(importBody.counts).toEqual({ texts: 1, lookups: 0, contexts: 0 });
    expect(importBody.preferences.language).toBe("fr");

    // Export and import reject a stale session and leave the library in place.
    mockState.sessionCreatedAt = new Date(
      Temporal.Now.instant().subtract({ hours: 1 }).epochMilliseconds,
    );
    const staleExport = await getAccountExport(
      new Request("http://localhost/api/account/export"),
    );
    expect(staleExport.status).toBe(403);
    expect(await staleExport.json()).toEqual({
      error: "Confirm with your sign-in provider, then retry.",
    });

    const staleImport = await postAccountImport(
      jsonReq("http://localhost/api/account/import", "POST", {
        version: 1,
        texts: [],
        lookups: [],
        contexts: [],
      }),
    );
    expect(staleImport.status).toBe(403);
    const afterStale = await getBootstrap(
      new Request("http://localhost/api/bootstrap"),
    );
    const afterStaleBody = await afterStale.json();
    expect(
      afterStaleBody.texts.map((row: { id: string }) => row.id),
    ).toContain("imp-t1");

    // DELETE /api/account/data rejects stale sessions with 403.
    const staleDel = await deleteAccountData(
      jsonReq("http://localhost/api/account/data", "DELETE"),
    );
    expect(staleDel.status).toBe(403);

    // Recent session wipes all account data.
    mockState.sessionCreatedAt = new Date(
      Temporal.Now.instant().epochMilliseconds,
    );
    const recentDel = await deleteAccountData(
      jsonReq("http://localhost/api/account/data", "DELETE"),
    );
    expect(recentDel.status).toBe(200);
    expect(await recentDel.json()).toEqual({ ok: true });

    const bootAfter = await getBootstrap(
      new Request("http://localhost/api/bootstrap"),
    );
    expect(await bootAfter.json()).toEqual({ preferences: null, texts: [] });
  }, 20_000);
});
