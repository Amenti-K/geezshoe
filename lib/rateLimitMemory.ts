interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5000;

function prune(now: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [k, v] of buckets) {
    if (v.resetAt <= now) buckets.delete(k);
  }
  if (buckets.size > MAX_BUCKETS) {
    let excess = buckets.size - MAX_BUCKETS;
    for (const k of buckets.keys()) {
      if (excess-- <= 0) break;
      buckets.delete(k);
    }
  }
}

/** Counts one event for `key` within a window. */
export function recordHit(key: string, windowMs: number): void {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    prune(now);
    return;
  }
  entry.count += 1;
}

/** Checks a key WITHOUT counting. */
export function isLimited(key: string, limit: number): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now || entry.count < limit) {
    return { limited: false, retryAfterSec: 0 };
  }
  return { limited: true, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
}

/**
 * Check-and-count in one call. BEST EFFORT ONLY: counters live in this server instance's memory,
 * so on Vercel they are not shared between instances and reset when an instance is recycled.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): { ok: boolean; retryAfterSec: number } {
  const check = isLimited(key, limit);
  if (check.limited) return { ok: false, retryAfterSec: check.retryAfterSec };
  recordHit(key, windowMs);
  return { ok: true, retryAfterSec: 0 };
}

/**
 * Client IP, or null when it cannot be determined.
 * - On Vercel, x-vercel-forwarded-for / x-real-ip are set by Vercel and cannot be forged by the client.
 * - On any other host, set CLIENT_IP_HEADER to a header that YOUR reverse proxy overwrites
 *   (for example "x-real-ip"). Without it, these headers can be spoofed by the client, which only
 *   lets a spammer evade this soft limit.
 * - X-Forwarded-For is never trusted by default because clients can send their own value.
 */
export function getClientIp(req: Request): string | null {
  const custom = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
  if (custom) {
    return req.headers.get(custom)?.split(",")[0]?.trim() || null;
  }
  return (
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    null
  );
}
