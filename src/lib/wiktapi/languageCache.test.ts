import { describe, expect, it } from "vitest";
import { createLanguageCache } from "./languageCache";

describe("createLanguageCache", () => {
  it("runs one refresh for overlapping misses and serves a hit without loading", async () => {
    let now = 0;
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cache = createLanguageCache({
      ttlMs: 1_000,
      now: () => now,
      load: async () => {
        calls += 1;
        await gate;
        return ["en"];
      },
    });

    const first = cache.get();
    const second = cache.get();
    release();
    expect(await first).toEqual(["en"]);
    expect(await second).toEqual(["en"]);
    expect(calls).toBe(1);

    now = 500;
    expect(await cache.get()).toEqual(["en"]);
    expect(calls).toBe(1);
  });

  it("keeps the previous list when a later refresh fails", async () => {
    let now = 0;
    let fail = false;
    const cache = createLanguageCache({
      ttlMs: 1_000,
      now: () => now,
      load: async () => {
        if (fail) throw new Error("upstream");
        return ["en"];
      },
    });

    expect(await cache.get()).toEqual(["en"]);
    now = 2_000;
    fail = true;
    expect(await cache.get()).toEqual(["en"]);
  });

  it("surfaces the error when the first load fails", async () => {
    const cache = createLanguageCache({
      ttlMs: 1_000,
      now: () => 0,
      load: async () => {
        throw new Error("upstream");
      },
    });
    await expect(cache.get()).rejects.toThrow("upstream");
  });
});
