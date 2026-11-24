import {
  WIKTAPI_RATE_BURST,
  WIKTAPI_RATE_PER_MINUTE,
  WIKTAPI_RATE_WAIT_MS,
} from "@/lib/config";
import { WiktapiError } from "./shared";

/**
 * Process-local token bucket for outbound Wiktapi calls.
 * On serverless each instance has its own bucket; still caps bursts from
 * one runtime and is enough for local/dev courtesy limiting.
 */
let tokens = WIKTAPI_RATE_BURST;
let lastRefillMs = Date.now();
let chain: Promise<void> = Promise.resolve();

function refill(now: number): void {
  const elapsed = now - lastRefillMs;
  if (elapsed <= 0) return;
  const ratePerMs = WIKTAPI_RATE_PER_MINUTE / 60_000;
  tokens = Math.min(WIKTAPI_RATE_BURST, tokens + elapsed * ratePerMs);
  lastRefillMs = now;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function takeToken(): Promise<void> {
  const deadline = Date.now() + WIKTAPI_RATE_WAIT_MS;

  for (;;) {
    const now = Date.now();
    refill(now);
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }

    if (now >= deadline) {
      throw new WiktapiError(
        "Glossamer is sending lookups too quickly. Try again in a moment.",
        429,
      );
    }

    const ratePerMs = WIKTAPI_RATE_PER_MINUTE / 60_000;
    const need = 1 - tokens;
    const waitMs = Math.min(
      Math.ceil(need / ratePerMs) + 5,
      deadline - now,
    );
    await sleep(Math.max(waitMs, 20));
  }
}

/** Wait for a rate-limit token, then proceed (serialized across callers). */
export function acquireWiktapiSlot(): Promise<void> {
  const run = chain.then(takeToken, takeToken);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
