import { describe, expect, it, vi } from "vitest";
import {
  createAccountStore,
  deleteAllAccountData,
  mergeGuestIntoAccount,
} from "./accountStore";
import { readGuestPreferences, writeGuestPreferences } from "./guestPreferences";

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("createAccountStore", () => {
  it("mints a single UUID before retrying createText and recordLookup so retries are idempotent", async () => {
    const sentTextBodies: Record<string, unknown>[] = [];
    const fetchText = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      sentTextBodies.push(JSON.parse(String(init?.body)));
      if (sentTextBodies.length === 1) {
        return jsonResponse({ error: "transient" }, 502);
      }
      return jsonResponse(
        {
          text: {
            id: sentTextBodies[0]!.id,
            title: "T",
            language: "la",
            languageLabel: "Latin",
            content: "Salve",
            created_at: 100,
            updated_at: 100,
          },
        },
        201,
      );
    });

    const store = createAccountStore("user-1", {
      fetchImpl: fetchText,
      isOnline: () => true,
      sleep: async () => undefined,
      storage: makeMemoryStorage(),
    });

    const created = await store.createText({
      title: "T",
      language: "la",
      languageLabel: "Latin",
      content: "Salve",
    });

    expect(created.ok).toBe(true);
    expect(sentTextBodies).toHaveLength(2);
    expect(typeof sentTextBodies[0]!.id).toBe("string");
    expect(sentTextBodies[0]!.id).toBe(sentTextBodies[1]!.id);

    const sentLookupBodies: Record<string, unknown>[] = [];
    const fetchLookup = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_url, init) => {
        sentLookupBodies.push(JSON.parse(String(init?.body)));
        if (sentLookupBodies.length === 1) {
          throw new TypeError("connection reset");
        }
        return jsonResponse(
          {
            lookup: {
              id: sentLookupBodies[0]!.id,
              language: "la",
              edition: "en",
              surface: "salve",
              sentence: "Salve.",
              lemma: "salve",
              status: "found",
              looked_up_at: 200,
            },
            contexts: ["Salve."],
          },
          201,
        );
      });

    const store2 = createAccountStore("user-1", {
      fetchImpl: fetchLookup,
      isOnline: () => true,
      sleep: async () => undefined,
      storage: makeMemoryStorage(),
    });

    const recorded = await store2.recordLookup({
      language: "la",
      surface: "salve",
      sentence: "Salve.",
      lemma: "salve",
      status: "found",
    });

    expect(recorded.ok).toBe(true);
    expect(sentLookupBodies).toHaveLength(2);
    expect(sentLookupBodies[0]!.id).toBe(sentLookupBodies[1]!.id);
  });

  it("caches account preferences for boot without clobbering guest preferences", async () => {
    const storage = makeMemoryStorage();
    writeGuestPreferences({ palette: "sand", language: "en", languageLabel: "English" }, storage);

    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        preferences: {
          language: "grc",
          languageLabel: "Ancient Greek",
          highlighting: false,
          palette: "ash",
        },
        texts: [],
      }),
    );

    const store = createAccountStore("user-1", {
      fetchImpl,
      isOnline: () => true,
      sleep: async () => undefined,
      storage,
    });

    const boot = await store.bootstrap();
    expect(boot.ok).toBe(true);

    // Boot key reflects signed-in account's palette ("ash").
    expect(JSON.parse(storage.getItem("glossamer.preferences")!).palette).toBe(
      "ash",
    );
    // Guest preferences remain intact ("sand").
    expect(readGuestPreferences(storage).palette).toBe("sand");
  });

  it("does not retry importData or deleteAllAccountData on 500", async () => {
    const fetchImport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "fail" }, 500));
    const store = createAccountStore("user-1", {
      fetchImpl: fetchImport,
      isOnline: () => true,
      sleep: async () => undefined,
      storage: makeMemoryStorage(),
    });
    const imp = await store.importData({ version: 1, texts: [], lookups: [], contexts: [] });
    expect(imp.ok).toBe(false);
    expect(fetchImport).toHaveBeenCalledTimes(1);

    const fetchDel = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "fail" }, 500));
    const del = await deleteAllAccountData({
      fetchImpl: fetchDel,
      isOnline: () => true,
      sleep: async () => undefined,
    });
    expect(del.ok).toBe(false);
    expect(fetchDel).toHaveBeenCalledTimes(1);
  });

  it("requests the next history page with the cursor pair", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        lookups: [],
        next: { looked_up_at: 20, id: "older" },
      }),
    );
    const store = createAccountStore("user-1", {
      fetchImpl,
      isOnline: () => true,
      sleep: async () => undefined,
      storage: makeMemoryStorage(),
    });

    const page = await store.listLookups("la", {
      looked_up_at: 30,
      id: "newer",
    });

    expect(page.ok).toBe(true);
    if (page.ok) {
      expect(page.value.next).toEqual({ looked_up_at: 20, id: "older" });
    }
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/lookups?lang=la&before=30&before_id=newer",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("merges guest snapshot via POST /api/account/merge", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        ok: true,
        counts: { texts: 1, lookups: 2, contexts: 1 },
        reassigned: { texts: 0, lookups: 0 },
        skipped: [],
      }),
    );

    const res = await mergeGuestIntoAccount(
      { texts: [], lookups: [], contexts: [] },
      { fetchImpl, isOnline: () => true, sleep: async () => undefined },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        counts: { texts: 1, lookups: 2, contexts: 1 },
        reassigned: { texts: 0, lookups: 0 },
      },
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "/api/account/merge",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
