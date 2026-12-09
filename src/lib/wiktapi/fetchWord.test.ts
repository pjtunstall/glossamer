import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WIKTAPI_MAX_BODY_BYTES } from "@/lib/config";
import { fetchTrimmedWord } from "./fetchWord";

vi.mock("@/lib/redis", () => ({
  getRedis: () => null,
}));

const previous = process.env.WIKTAPI_BASE_URL;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  if (previous === undefined) delete process.env.WIKTAPI_BASE_URL;
  else process.env.WIKTAPI_BASE_URL = previous;
});

describe("fetchTrimmedWord", () => {
  it("rejects a redirect once and does not request the Location", async () => {
    process.env.WIKTAPI_BASE_URL = "https://wiktapi.test";
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      urls.push(String(input));
      expect(init?.redirect).toBe("error");
      // A body that would parse. Treating the 302 as success would return the word.
      return new Response(
        JSON.stringify({ word: "cat", edition: "en", entries: [] }),
        {
          status: 302,
          headers: {
            location: "https://evil.test/word",
            "content-type": "application/json",
          },
        },
      );
    };

    await expect(fetchTrimmedWord("cat", null, fetchImpl)).rejects.toMatchObject({
      status: 502,
      message: "Failed to reach Wiktapi",
    });
    expect(urls).toEqual(["https://wiktapi.test/v1/en/word/cat"]);
  });

  it("rejects a body over the cap once and does not parse it", async () => {
    process.env.WIKTAPI_BASE_URL = "https://wiktapi.test";
    let calls = 0;
    const body = JSON.stringify({ word: "cat", edition: "en", entries: [] });
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      // The bytes are a real entry. Only the declared length is over the cap.
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": String(WIKTAPI_MAX_BODY_BYTES + 1),
        },
      });
    };

    await expect(fetchTrimmedWord("cat", "en", fetchImpl)).rejects.toMatchObject({
      status: 502,
      message: expect.stringMatching(/too large/),
    });
    expect(calls).toBe(1);
  });

  it("asks /definitions for Any and copies each entry language", async () => {
    process.env.WIKTAPI_BASE_URL = "https://wiktapi.test";
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/definitions")) {
        return new Response(
          JSON.stringify({
            word: "casa",
            edition: "en",
            definitions: [
              {
                lang_code: "es",
                pos: "noun",
                senses: [{ glosses: ["house"] }],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          word: "casa",
          edition: "en",
          entries: [{ senses: [{ glosses: ["house"] }], sounds: [], forms: [] }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const result = await fetchTrimmedWord("casa", null, fetchImpl);
    expect(urls).toEqual([
      "https://wiktapi.test/v1/en/word/casa",
      "https://wiktapi.test/v1/en/word/casa/definitions",
    ]);
    expect(result.entries[0]).toMatchObject({
      lang: "Spanish",
      lang_code: "es",
      pos: "noun",
    });
  });

  it("does not ask /definitions for a chosen language", async () => {
    process.env.WIKTAPI_BASE_URL = "https://wiktapi.test";
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(
        JSON.stringify({
          word: "casa",
          edition: "en",
          entries: [{ senses: [{ glosses: ["house"] }], sounds: [], forms: [] }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const result = await fetchTrimmedWord("casa", "es", fetchImpl);
    expect(urls).toEqual(["https://wiktapi.test/v1/en/word/casa?lang=es"]);
    expect(result.entries[0]?.lang).toBeUndefined();
  });

  it("returns the word entries when /definitions fails", async () => {
    process.env.WIKTAPI_BASE_URL = "https://wiktapi.test";
    const fetchImpl: typeof fetch = async (input) => {
      if (String(input).endsWith("/definitions")) {
        return new Response("no", { status: 502 });
      }
      return new Response(
        JSON.stringify({
          word: "casa",
          edition: "en",
          entries: [{ senses: [{ glosses: ["house"] }], sounds: [], forms: [] }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const result = await fetchTrimmedWord("casa", null, fetchImpl);
    expect(result.entries[0]?.senses[0]?.glosses).toEqual(["house"]);
    expect(result.entries[0]?.lang_code).toBeUndefined();
  });
});
