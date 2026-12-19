import { describe, expect, it, vi } from "vitest";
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

describe("runLookup + reopenHistoryLookup", () => {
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
});
