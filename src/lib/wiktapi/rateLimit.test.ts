import { describe, expect, it } from "vitest";
import { createWiktapiLimiter, type RateClock } from "./rateLimit";

describe("createWiktapiLimiter", () => {
  it("refuses the caller past the burst without queueing them", async () => {
    // No tokens and no refill. Eight callers fill the queue and one sleep starts.
    // The ninth is refused before that sleep ends, and releasing it does not schedule another.
    let now = 0;
    const gate: { release: (() => void) | null } = { release: null };
    const sleeps: number[] = [];
    const clock: RateClock = {
      now: () => now,
      sleep: (ms) =>
        new Promise((resolve) => {
          sleeps.push(ms);
          gate.release = () => {
            now += ms;
            resolve();
          };
        }),
    };
    const limiter = createWiktapiLimiter({
      burst: 8,
      perMinute: 0,
      waitMs: 5_000,
      initialTokens: 0,
      clock,
    });

    const results = [];
    for (let i = 0; i < 9; i += 1) {
      results.push(limiter.acquire().then(() => "ok", (error: unknown) => error));
    }

    const ninth = await results[8];
    expect(ninth).toMatchObject({ status: 429 });
    expect(sleeps).toEqual([5_000]);
    gate.release?.();
    const settled = await Promise.all(results.slice(0, 8));
    for (const result of settled) {
      expect(result).toMatchObject({ status: 429 });
    }
    expect(sleeps).toEqual([5_000]);
  });

  it("expires an admitted caller from the time they asked, not when they reach the front", async () => {
    // The first caller sleeps until its own deadline, and time jumps there.
    // The second asked at the same moment, so that deadline has passed too.
    // A deadline taken at the front of the queue would start a second sleep.
    let now = 0;
    const gate: { release: (() => void) | null } = { release: null };
    const sleeps: number[] = [];
    const clock: RateClock = {
      now: () => now,
      sleep: (ms) =>
        new Promise((resolve) => {
          sleeps.push(ms);
          gate.release = () => {
            now = 5_000;
            resolve();
          };
        }),
    };
    const limiter = createWiktapiLimiter({
      burst: 2,
      perMinute: 0,
      waitMs: 5_000,
      initialTokens: 0,
      clock,
    });

    const first = limiter.acquire().then(() => "ok", (error: unknown) => error);
    await Promise.resolve();
    const second = limiter.acquire().then(() => "ok", (error: unknown) => error);
    expect(sleeps).toEqual([5_000]);
    gate.release?.();
    expect(await first).toMatchObject({ status: 429 });
    expect(await second).toMatchObject({ status: 429 });
    expect(sleeps).toEqual([5_000]);
  });

  it("allows the caller when the shared bucket throws", async () => {
    const limiter = createWiktapiLimiter({
      draw: async () => {
        throw new Error("down");
      },
    });
    await expect(limiter.acquire()).resolves.toBeUndefined();
  });

  it("caps a shared-bucket wait at the deadline taken when the caller asked", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const clock: RateClock = {
      now: () => now,
      sleep: (ms) => {
        sleeps.push(ms);
        now += ms;
        return Promise.resolve();
      },
    };
    const limiter = createWiktapiLimiter({
      burst: 2,
      perMinute: 30,
      waitMs: 5_000,
      clock,
      draw: async () => ({ granted: false, waitMs: 60_000 }),
    });

    const result = await limiter.acquire().then(
      () => "ok",
      (error: unknown) => error,
    );
    expect(result).toMatchObject({ status: 429 });
    expect(sleeps).toEqual([5_000]);
  });
});
