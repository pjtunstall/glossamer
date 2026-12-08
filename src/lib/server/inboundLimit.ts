import {
  ACCOUNT_INBOUND_BURST,
  ACCOUNT_INBOUND_PER_MINUTE,
  DEFINE_INBOUND_BURST,
  DEFINE_INBOUND_PER_MINUTE,
} from "@/lib/config";
import { getRedis } from "@/lib/redis";
import {
  drawSharedToken,
  noteStoreDown,
  type TokenRedis,
} from "@/lib/server/sharedBucket";

type Bucket = { tokens: number; updatedAt: number };

/**
 * Process-local token bucket, keyed by client address.
 * Each serverless isolate has its own buckets. Account writes use Redis instead.
 */
export function createKeyedLimiter(options: {
  burst: number;
  perMinute: number;
  now?: () => number;
}) {
  const now = options.now ?? (() => Temporal.Now.instant().epochMilliseconds);
  const buckets = new Map<string, Bucket>();

  function allow(key: string): boolean {
    const t = now();
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { tokens: options.burst, updatedAt: t };
      buckets.set(key, bucket);
      if (buckets.size > 4_000) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
    }
    const elapsed = t - bucket.updatedAt;
    if (elapsed > 0 && options.perMinute > 0) {
      const ratePerMs = options.perMinute / 60_000;
      bucket.tokens = Math.min(options.burst, bucket.tokens + elapsed * ratePerMs);
      bucket.updatedAt = t;
    }
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  return { allow };
}

const defineLimiter = createKeyedLimiter({
  burst: DEFINE_INBOUND_BURST,
  perMinute: DEFINE_INBOUND_PER_MINUTE,
});

const ACCOUNT_STORE_DOWN =
  "Account rate limit store is unavailable. Requests are refused until it responds.";

export type AccountLimitDecision = "allow" | "limited" | "unavailable";

/** Shared per-user cap. A missing or failed store refuses the request. */
export async function allowAccountRequest(
  userId: string,
  redis: TokenRedis | null = getRedis(),
): Promise<AccountLimitDecision> {
  if (!redis) {
    noteStoreDown("account", ACCOUNT_STORE_DOWN);
    return "unavailable";
  }
  try {
    const drawn = await drawSharedToken(
      redis,
      `rl:account:${userId}`,
      ACCOUNT_INBOUND_BURST,
      ACCOUNT_INBOUND_PER_MINUTE,
    );
    return drawn.granted ? "allow" : "limited";
  } catch {
    noteStoreDown("account", ACCOUNT_STORE_DOWN);
    return "unavailable";
  }
}

export function allowDefineRequest(clientKey: string): boolean {
  return defineLimiter.allow(clientKey);
}

/** First address in `x-forwarded-for`, else `x-real-ip`, else a shared local key. */
export function requestClientKey(request: {
  headers: { get(name: string): string | null };
}): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = request.headers.get("x-real-ip")?.trim();
  return real || "local";
}
