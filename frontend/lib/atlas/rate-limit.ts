type Bucket = {
  timestamps: number[];
};

const globalForRateLimit = globalThis as unknown as {
  __atlasRateLimitBuckets?: Map<string, Bucket>;
};

function getBuckets(): Map<string, Bucket> {
  if (!globalForRateLimit.__atlasRateLimitBuckets) {
    globalForRateLimit.__atlasRateLimitBuckets = new Map<string, Bucket>();
  }
  return globalForRateLimit.__atlasRateLimitBuckets;
}

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAtMs: number;
  retryAfterSec: number;
};

/**
 * In-memory sliding-window rate limiter (no external DB required).
 */
export function checkRateLimit(
  key: string,
  limit = 30,
  windowMs = 60_000,
  nowMs = Date.now()
): RateLimitResult {
  const buckets = getBuckets();
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeWindow = Math.max(1_000, Math.floor(windowMs));
  const cutoff = nowMs - safeWindow;

  // Opportunistic cleanup to keep memory bounded
  if (buckets.size > 2000) {
    for (const [k, v] of buckets.entries()) {
      const pruned = v.timestamps.filter((t) => t > cutoff);
      if (pruned.length === 0) buckets.delete(k);
      else v.timestamps = pruned;
    }
  }

  const bucket = buckets.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= safeLimit) {
    const oldest = bucket.timestamps[0] ?? nowMs;
    const resetAtMs = oldest + safeWindow;
    const retryAfterSec = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
    buckets.set(key, bucket);
    return {
      allowed: false,
      remaining: 0,
      limit: safeLimit,
      resetAtMs,
      retryAfterSec,
    };
  }

  bucket.timestamps.push(nowMs);
  buckets.set(key, bucket);
  const oldest = bucket.timestamps[0] ?? nowMs;
  const resetAtMs = oldest + safeWindow;
  return {
    allowed: true,
    remaining: Math.max(0, safeLimit - bucket.timestamps.length),
    limit: safeLimit,
    resetAtMs,
    retryAfterSec: 0,
  };
}

export function clientRateLimitKey(req: Request, scope: string): string {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = fwd ? fwd.split(",")[0].trim() : req.headers.get("x-real-ip") || "local";
  return `${scope}:${ip}`;
}

export function resetRateLimitsForTests(): void {
  getBuckets().clear();
}
