// Repent Enterprise — in-memory rate limiter for PUBLIC endpoints.
// Developed and Powered by KINGSTECH PLC.
//
// Generalizes the login rate-limiting idea (LoginAttempt) into a reusable,
// zero-DB primitive for the public shop surface, where writing a DB row per
// browse request would amplify traffic onto the production database.
//
// Honest limitation (documented in docs/ECOMMERCE-STAGE1-FOUNDATION.md):
// the window state lives in process memory, so the limit is PER SERVERLESS
// INSTANCE, not global across all visitors of all instances. It stops a
// single client from hammering one instance (the observed abuse pattern for
// catalog scraping) but is not a DDoS control. Sensitive public mutations
// (payments, accounts — later stages) will use the DB-backed pattern
// (LoginAttempt) or a global store before they launch.
//
// Tunables (optional env, applied at request time):
//   PUBLIC_RATE_LIMIT_MAX        — requests allowed per window (default 60)
//   PUBLIC_RATE_LIMIT_WINDOW_MS  — window length in ms (default 60_000)

import { NextRequest } from 'next/server';

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

const DEFAULT_MAX = 60;
const DEFAULT_WINDOW_MS = 60_000;

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === '') return fallback;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function rateLimitConfig(): { max: number; windowMs: number } {
  return {
    max: envInt('PUBLIC_RATE_LIMIT_MAX', DEFAULT_MAX),
    windowMs: envInt('PUBLIC_RATE_LIMIT_WINDOW_MS', DEFAULT_WINDOW_MS),
  };
}

// key -> recent request timestamps (sliding window)
const hits = new Map<string, number[]>();
let lastPrune = 0;

function prune(now: number, windowMs: number) {
  // Periodic full prune keeps the map from growing without bound across a
  // long-lived instance; per-key pruning happens on every check anyway.
  if (now - lastPrune < 30_000) return;
  lastPrune = now;
  const cutoff = now - windowMs;
  for (const [key, stamps] of hits) {
    const alive = stamps.filter((t) => t > cutoff);
    if (alive.length === 0) hits.delete(key);
    else if (alive.length !== stamps.length) hits.set(key, alive);
  }
}

/** Public client IP (Vercel sets x-forwarded-for / x-real-ip). */
export function publicClientIp(req: NextRequest): string {
  return (
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/**
 * Check a sliding-window budget for this request. Returns the verdict; the
 * caller (route wrapper) turns { allowed: false } into a 429 response.
 *
 * @param bucket  logical bucket name, e.g. 'public.shop.read' — all routes in
 *                the same bucket share one budget per client.
 * @param max     optional override of the env-configured max.
 */
export function enforceRateLimit(req: NextRequest, bucket: string, max?: number): RateLimitResult {
  const { max: envMax, windowMs } = rateLimitConfig();
  const limit = Math.max(1, max ?? envMax);
  const now = Date.now();
  prune(now, windowMs);

  const key = `${bucket}:${publicClientIp(req)}`;
  const cutoff = now - windowMs;
  const stamps = (hits.get(key) ?? []).filter((t) => t > cutoff);

  if (stamps.length >= limit) {
    const oldest = stamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, retryAfterSeconds: retryAfterSec };
  }

  stamps.push(now);
  hits.set(key, stamps);
  return { allowed: true };
}
