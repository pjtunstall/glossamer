import { afterEach, describe, expect, it } from "vitest";
import { WIKTAPI_MAX_BODY_BYTES } from "@/lib/config";
import { fetchTrimmedWord } from "./fetchWord";

const previous = process.env.WIKTAPI_BASE_URL;

afterEach(() => {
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
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.test/word" },
      });
    };

    await expect(fetchTrimmedWord("cat", null, fetchImpl)).rejects.toMatchObject({
      status: 502,
    });
    expect(urls).toEqual(["https://wiktapi.test/v1/en/word/cat"]);
  });

  it("rejects a body over the cap once and does not parse it", async () => {
    process.env.WIKTAPI_BASE_URL = "https://wiktapi.test";
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": String(WIKTAPI_MAX_BODY_BYTES + 1),
        },
      });
    };

    await expect(fetchTrimmedWord("cat", "en", fetchImpl)).rejects.toMatchObject({
      status: 502,
    });
    expect(calls).toBe(1);
  });
});
