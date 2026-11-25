import {
  DEFINE_INBOUND_BURST,
  DEFINE_INBOUND_PER_MINUTE,
  SYNC_INBOUND_BURST,
  SYNC_INBOUND_PER_MINUTE,
} from "@/lib/config";

type Bucket = { tokens: number; updatedAt: number };

/**
 * Process-local token bucket, keyed by user id or client address.
 * Each serverless isolate has its own buckets.
 */
export function createKeyedLimiter(options: {
  burst: number;
  perMinute: number;
  now?: () => number;
}) {
  const now = options.now ?? (() => Date.now());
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

const syncLimiter = createKeyedLimiter({
  burst: SYNC_INBOUND_BURST,
  perMinute: SYNC_INBOUND_PER_MINUTE,
});

const defineLimiter = createKeyedLimiter({
  burst: DEFINE_INBOUND_BURST,
  perMinute: DEFINE_INBOUND_PER_MINUTE,
});

export function allowSyncRequest(userId: string): boolean {
  return syncLimiter.allow(userId);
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
