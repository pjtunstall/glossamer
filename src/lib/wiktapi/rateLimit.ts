import {
  WIKTAPI_RATE_BURST,
  WIKTAPI_RATE_PER_MINUTE,
  WIKTAPI_RATE_WAIT_MS,
} from "@/lib/config";
import { getRedis } from "@/lib/redis";
import {
  drawSharedToken,
  noteStoreDown,
  type TokenDraw,
} from "@/lib/server/sharedBucket";
import { WiktapiError } from "./shared";

export type RateClock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export type RateLimiterOptions = {
  burst?: number;
  perMinute?: number;
  waitMs?: number;
  initialTokens?: number;
  clock?: RateClock;
  /** Shared bucket. When this throws, the caller is allowed through. */
  draw?: () => Promise<TokenDraw>;
};

const realClock: RateClock = {
  now: () => Temporal.Now.instant().epochMilliseconds,
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

function rateLimitError(): WiktapiError {
  return new WiktapiError(
    "Glossamer is sending lookups too quickly. Try again in a moment.",
    429,
  );
}

const WIKTAPI_STORE_DOWN =
  "Wiktapi rate limit store is unavailable. Lookups are allowed until it responds.";

/**
 * Token bucket for outbound Wiktapi calls. The wait starts when the caller
 * asks, and callers beyond the burst are refused without joining the queue.
 * The queue depth is per process. Tokens come from Redis when `draw` is set,
 * so every running copy shares one bucket.
 */
export function createWiktapiLimiter(options: RateLimiterOptions = {}) {
  const burst = options.burst ?? WIKTAPI_RATE_BURST;
  const perMinute = options.perMinute ?? WIKTAPI_RATE_PER_MINUTE;
  const waitMs = options.waitMs ?? WIKTAPI_RATE_WAIT_MS;
  const clock = options.clock ?? realClock;
  const draw = options.draw;

  let tokens = options.initialTokens ?? burst;
  let lastRefillMs = clock.now();
  let chain: Promise<void> = Promise.resolve();
  let waiting = 0;

  function refill(now: number): void {
    const elapsed = now - lastRefillMs;
    if (elapsed <= 0 || perMinute <= 0) return;
    const ratePerMs = perMinute / 60_000;
    tokens = Math.min(burst, tokens + elapsed * ratePerMs);
    lastRefillMs = now;
  }

  function sleepMs(now: number, deadline: number): number {
    const ratePerMs = perMinute / 60_000;
    if (ratePerMs <= 0) return Math.max(deadline - now, 0);
    const need = 1 - tokens;
    return Math.min(Math.ceil(need / ratePerMs) + 5, deadline - now);
  }

  async function takeToken(deadline: number): Promise<void> {
    for (;;) {
      const now = clock.now();
      if (draw) {
        if (now >= deadline) throw rateLimitError();
        let drawn: TokenDraw;
        try {
          drawn = await draw();
        } catch {
          return;
        }
        if (drawn.granted) return;
        const remaining = deadline - clock.now();
        if (remaining <= 0) throw rateLimitError();
        const pause =
          drawn.waitMs < 0
            ? remaining
            : Math.min(Math.max(drawn.waitMs + 5, 20), remaining);
        await clock.sleep(pause);
        continue;
      }
      refill(now);
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      if (now >= deadline) throw rateLimitError();
      const wait = Math.max(sleepMs(now, deadline), 20);
      await clock.sleep(Math.min(wait, Math.max(deadline - now, 0)));
    }
  }

  function acquire(): Promise<void> {
    if (waiting >= burst) return Promise.reject(rateLimitError());
    waiting += 1;
    const deadline = clock.now() + waitMs;
    const run = chain.then(
      () => takeToken(deadline),
      () => takeToken(deadline),
    );
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      waiting -= 1;
    });
  }

  return { acquire };
}

const limiter = createWiktapiLimiter({
  async draw() {
    const redis = getRedis();
    if (!redis) {
      noteStoreDown("wiktapi", WIKTAPI_STORE_DOWN);
      return { granted: true, waitMs: 0 };
    }
    try {
      return await drawSharedToken(
        redis,
        "rl:wiktapi",
        WIKTAPI_RATE_BURST,
        WIKTAPI_RATE_PER_MINUTE,
      );
    } catch {
      noteStoreDown("wiktapi", WIKTAPI_STORE_DOWN);
      return { granted: true, waitMs: 0 };
    }
  },
});

/** Wait for a shared rate-limit token, or fail with 429. One attempt. */
export function acquireWiktapiSlot(): Promise<void> {
  return limiter.acquire();
}
