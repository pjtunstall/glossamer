import { describe, expect, it } from "vitest";
import { drawSharedToken, readTokenDraw } from "./sharedBucket";

describe("readTokenDraw", () => {
  it("reads a grant and a refusal", () => {
    expect(readTokenDraw([1, 0])).toEqual({ granted: true, waitMs: 0 });
    expect(readTokenDraw([0, 2500])).toEqual({ granted: false, waitMs: 2500 });
  });

  it("rejects a reply the bucket cannot use", () => {
    expect(() => readTokenDraw("PONG")).toThrow(/Unexpected rate-limit reply/);
    expect(() => readTokenDraw([2, 0])).toThrow(/Unexpected rate-limit reply/);
  });
});

describe("drawSharedToken", () => {
  it("sends the key and the bucket size to the script", async () => {
    let seen: { keys: string[]; args: string[] } | undefined;
    const drawn = await drawSharedToken(
      {
        async eval(_script, keys, args) {
          seen = { keys, args };
          return [1, 0];
        },
      },
      "rl:wiktapi",
      8,
      30,
    );
    expect(drawn).toEqual({ granted: true, waitMs: 0 });
    expect(seen).toEqual({ keys: ["rl:wiktapi"], args: ["8", "30"] });
  });
});
