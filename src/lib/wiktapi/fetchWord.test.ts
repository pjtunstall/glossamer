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
});
