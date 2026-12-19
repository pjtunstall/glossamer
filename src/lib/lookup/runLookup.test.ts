import { afterEach, describe, expect, it, vi } from "vitest";
import { FORM_OF_MAX_DEPTH } from "@/lib/config";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

const cacheMap = new Map<string, TrimmedWordResponse>();

vi.mock("@/lib/db/definitionsDb", () => ({
  getCachedDefinition: vi.fn(async (lang: string, word: string) => {
    return cacheMap.get(`${lang}\0${word}`) ?? null;
  }),
  putCachedDefinition: vi.fn(
    async (
      lang: string,
      entry: TrimmedWordResponse,
      requestedHeadword?: string,
    ) => {
      cacheMap.set(`${lang}\0${entry.word}`, entry);
      if (requestedHeadword && requestedHeadword !== entry.word) {
        cacheMap.set(`${lang}\0${requestedHeadword}`, entry);
      }
    },
  ),
}));

import { clearDefineCache } from "./fetchDefine";
import { reopenHistoryLookup } from "./reopenHistory";
import { openLemmaLink, runLookup } from "./runLookup";
import type { LibraryStore } from "@/lib/store/LibraryStore";

function makeWord(
  word: string,
  options?: { gloss?: string; formOf?: string[] },
): TrimmedWordResponse {
  return {
    word,
    edition: "en",
    entries: [
      {
        pos: "noun",
        sounds: [],
        forms: [],
        senses: [
          {
            glosses: [options?.gloss ?? `definition of ${word}`],
            ...(options?.formOf
              ? { form_of: options.formOf.map((w) => ({ word: w })) }
              : {}),
          },
        ],
      },
    ],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("runLookup + reopenHistoryLookup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearDefineCache();
    cacheMap.clear();
  });

  it("auto-follows a single form-of chain, caches definitions, and reopens history with contexts from LibraryStore", async () => {
    cacheMap.clear();
    clearDefineCache();

    // Seed shared definitions cache directly (no network needed).
    cacheMap.set(
      "la\0rosam",
      makeWord("rosam", { gloss: "accusative of rosa", formOf: ["rosa"] }),
    );
    cacheMap.set("la\0rosa", makeWord("rosa", { gloss: "rose" }));

    const result = await runLookup("rosam", "la");
    expect(result.status).toBe("found");
    expect(result.lemma).toBe("rosa");
    expect(result.opened.map((e) => e.word)).toEqual(["rosam", "rosa"]);
    expect(result.pendingLemmas).toEqual([]);

    const fakeStore = {
      kind: "account",
      userId: "u-1",
      listContexts: vi.fn(async () => ({
        ok: true as const,
        value: ["Rosam pulchram video."],
      })),
    } as unknown as LibraryStore;

    const reopened = await reopenHistoryLookup(fakeStore, {
      id: "l-1",
      language: "la",
      edition: "en",
      surface: "rosam",
      sentence: "Rosam pulchram video.",
      lemma: "rosa",
      status: "found",
      looked_up_at: 1000,
      chain: ["rosam", "rosa"],
    });

    expect(reopened.status).toBe("found");
    expect(reopened.lemma).toBe("rosa");
    expect(reopened.opened.map((e) => e.word)).toEqual(["rosam", "rosa"]);
    expect(reopened.contexts).toEqual(["Rosam pulchram video."]);
    expect(fakeStore.listContexts).toHaveBeenCalledWith("la", "rosa");
  });

  it("reopens an old history row that has no chain", async () => {
    cacheMap.clear();
    clearDefineCache();

    cacheMap.set(
      "la\0rosam",
      makeWord("rosam", { gloss: "accusative of rosa", formOf: ["rosa"] }),
    );
    cacheMap.set("la\0rosa", makeWord("rosa", { gloss: "rose" }));

    const fakeStore = {
      kind: "account",
      userId: "u-1",
      listContexts: vi.fn(async () => ({
        ok: true as const,
        value: ["Rosam pulchram video."],
      })),
    } as unknown as LibraryStore;

    const reopened = await reopenHistoryLookup(fakeStore, {
      id: "l-old",
      language: "la",
      edition: "en",
      surface: "rosam",
      sentence: "Rosam pulchram video.",
      lemma: "rosa",
      status: "found",
      looked_up_at: 1000,
    });

    expect(reopened.status).toBe("found");
    expect(reopened.opened.map((e) => e.word)).toEqual(["rosam", "rosa"]);
    expect(reopened.lemma).toBe("rosa");
    expect(reopened.contexts).toEqual(["Rosam pulchram video."]);
  });

  it("stops on multiple form-of targets and appends a chosen target via openLemmaLink", async () => {
    cacheMap.clear();
    clearDefineCache();

    cacheMap.set(
      "la\0dicho",
      makeWord("dicho", { formOf: ["decir", "dicha"] }),
    );
    cacheMap.set("la\0decir", makeWord("decir", { gloss: "to say" }));

    const initial = await runLookup("dicho", "la");
    expect(initial.status).toBe("found");
    expect(initial.lemma).toBeNull();
    expect(initial.pendingLemmas).toEqual(["decir", "dicha"]);

    const expanded = await openLemmaLink(initial, "decir", "la");
    expect(expanded.status).toBe("found");
    expect(expanded.lemma).toBe("decir");
    expect(expanded.opened.map((e) => e.word)).toEqual(["dicho", "decir"]);
  });

  it("leaves one further target as a link when a lemma link is opened", async () => {
    cacheMap.clear();
    clearDefineCache();

    cacheMap.set(
      "la\0dicho",
      makeWord("dicho", { formOf: ["decir", "dicha"] }),
    );
    cacheMap.set(
      "la\0decir",
      makeWord("decir", { gloss: "to say", formOf: ["dicere"] }),
    );
    cacheMap.set("la\0dicere", makeWord("dicere", { gloss: "to say" }));

    const initial = await runLookup("dicho", "la");
    const expanded = await openLemmaLink(initial, "decir", "la");

    expect(expanded.status).toBe("found");
    expect(expanded.lemma).toBe("decir");
    expect(expanded.opened.map((e) => e.word)).toEqual(["dicho", "decir"]);
    expect(expanded.pendingLemmas).toEqual(["dicere"]);
  });

  it("leaves one further target as a link when the depth cap is hit", async () => {
    cacheMap.clear();
    clearDefineCache();

    const words = ["a", "b", "c", "d", "e"];
    expect(words.length).toBe(FORM_OF_MAX_DEPTH + 2);
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i]!;
      const next = words[i + 1];
      cacheMap.set(
        `la\0${word}`,
        makeWord(word, next ? { formOf: [next] } : { gloss: `definition of ${word}` }),
      );
    }

    const result = await runLookup("a", "la");
    expect(result.status).toBe("found");
    expect(result.opened.map((e) => e.word)).toEqual(["a", "b", "c", "d"]);
    expect(result.pendingLemmas).toEqual(["e"]);
    expect(result.lemma).toBe("d");
  });

  it("leaves a missing next page as a link", async () => {
    cacheMap.clear();
    clearDefineCache();

    cacheMap.set(
      "la\0rosam",
      makeWord("rosam", { gloss: "accusative of rosa", formOf: ["rosa"] }),
    );

    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLookup("rosam", "la");
    expect(result.status).toBe("found");
    expect(result.opened.map((e) => e.word)).toEqual(["rosam"]);
    expect(result.pendingLemmas).toEqual(["rosa"]);
    expect(result.lemma).toBeNull();
    expect(fetchMock).toHaveBeenCalled();
  });

  it("stops the walk when a page has several targets", async () => {
    cacheMap.clear();
    clearDefineCache();

    cacheMap.set(
      "la\0dicho",
      makeWord("dicho", { formOf: ["decir", "dicha"] }),
    );
    cacheMap.set("la\0decir", makeWord("decir", { gloss: "to say" }));
    cacheMap.set("la\0dicha", makeWord("dicha", { gloss: "said" }));

    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLookup("dicho", "la");
    expect(result.status).toBe("found");
    expect(result.opened.map((e) => e.word)).toEqual(["dicho"]);
    expect(result.pendingLemmas).toEqual(["decir", "dicha"]);
    expect(result.lemma).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns an error with nothing opened when a follow-up fetch fails", async () => {
    cacheMap.clear();
    clearDefineCache();

    cacheMap.set(
      "la\0rosam",
      makeWord("rosam", { gloss: "accusative of rosa", formOf: ["rosa"] }),
    );

    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 502 }));
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runLookup("rosam", "la");
    expect(result.status).toBe("error");
    expect(result.opened).toEqual([]);
    expect(result.pendingLemmas).toEqual([]);
    expect(result.lemma).toBeNull();
    expect(result.errorMessage).toBe("Definition request failed (502).");
  });
});
