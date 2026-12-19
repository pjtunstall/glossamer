import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

vi.mock("@/lib/db/definitionsDb", () => ({
  getCachedDefinition: vi.fn(async () => null),
  putCachedDefinition: vi.fn(async () => undefined),
}));

import { clearDefineCache, fetchDefine } from "./fetchDefine";

function makeWord(
  word: string,
  options?: { langCode?: string },
): TrimmedWordResponse {
  return {
    word,
    edition: "en",
    entries: [
      {
        pos: "noun",
        senses: [{ glosses: [`definition of ${word}`] }],
        sounds: [],
        forms: [],
        ...(options?.langCode ? { lang_code: options.langCode } : {}),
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

describe("fetchDefine session cache", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    clearDefineCache();
    fetchMock.mockReset();
    vi.stubGlobal("window", { location: { origin: "http://localhost" } });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearDefineCache();
  });

  it("stores a hit with at least one entry and reuses it", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(makeWord("rosa")));

    const first = await fetchDefine("rosa", "la");
    const second = await fetchDefine("rosa", "la");

    expect(first.entries).toHaveLength(1);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not store an empty result", async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 404 }),
    );

    const first = await fetchDefine("xyzzy", "la");
    const second = await fetchDefine("xyzzy", "la");

    expect(first.entries).toEqual([]);
    expect(second.entries).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("skips the session cache when bypassSession is true", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(makeWord("rosa")));

    await fetchDefine("rosa", "la");
    await fetchDefine("rosa", "la", { bypassSession: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns an Any response with no language name and does not store it", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(makeWord("rosa")));

    const first = await fetchDefine("rosa", "?");
    const second = await fetchDefine("rosa", "?");

    expect(first.entries).toHaveLength(1);
    expect(first.entries[0]?.lang_code).toBeUndefined();
    expect(second.entries).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
