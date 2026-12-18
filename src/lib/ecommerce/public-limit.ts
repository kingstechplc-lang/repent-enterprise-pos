// Repent Enterprise — DB-backed rate limiter for SENSITIVE PUBLIC MUTATIONS
// (e-commerce Stage 3). Developed and Powered by KINGTECH PLC.
//
// Stage 1 documented an honest limitation: the in-memory limiter
// (src/lib/rate-limit.ts) is per serverless instance — Vercel's load balancer
// spreads a single client across instances, diluting the budget. Stage 1
// promised that "sensitive public mutations (Stage 3+: accounts, payments)
// will use the DB-backed pattern (LoginAttempt) before they launch". This is
// that pattern: every check counts real rows in a window (PublicAction table),
// so the budget is enforced across ALL instances.
//
// Cost control: each check also prunes expired rows for that bucket (indexed
// deleteMany) — the table stays proportional to live traffic, not history.
// Env-tunable budgets (see .env.example):
//   PUBLIC_CART_RATE_LIMIT_MAX         default 60  per 5 min  (cart writes)
//   PUBLIC_ORDER_RATE_LIMIT_MAX         default 5   per 10 min (order placement)
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';

export const PUBLIC_ACTION_BUCKETS = ['public.shop.cart', 'public.shop.order'] as const;
export type PublicActionBucket = (typeof PUBLIC_ACTION_BUCKETS)[number];

const WINDOW_MS = {
  'public.shop.cart': 5 * 60_000,
  'public.shop.order': 10 * 60_000,
} as const;

const DEFAULT_MAX: Record<PublicActionBucket, number> = {
  'public.shop.cart': 60,
  'public.shop.order': 5,
};

function envMax(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === '') return fallback;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function publicActionBudget(bucket: PublicActionBucket): { max: number; windowMs: number } {
  const envName =
    bucket === 'public.shop.cart' ? 'PUBLIC_CART_RATE_LIMIT_MAX' : 'PUBLIC_ORDER_RATE_LIMIT_MAX';
  return { max: envMax(envName, DEFAULT_MAX[bucket]), windowMs: WINDOW_MS[bucket] };
}

/**
 * Count + record a public mutation against the bucket's DB-backed budget.
 * Throws ApiError 429 RATE_LIMITED (with a real Retry-After) when exceeded —
 * the caller's route wrapper turns it into the standard JSON error envelope.
 */
export async function enforcePublicAction(
  bucket: PublicActionBucket,
  key: string
): Promise<void> {
  const { max, windowMs } = publicActionBudget(bucket);
  const since = new Date(Date.now() - windowMs);

  // Prune expired rows for this bucket (keeps the ledger proportional to live
  // traffic; runs on the check path so no cron is needed).
  await db.publicAction.deleteMany({
    where: { bucket, createdAt: { lt: since } },
  });

  const count = await db.publicAction.count({
    where: { bucket, key, createdAt: { gte: since } },
  });

  if (count >= max) {
    // Window slides from the oldest matching row — honest remaining seconds.
    const oldest = await db.publicAction.findFirst({
      where: { bucket, key, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const retryAfterSec = oldest
      ? Math.max(1, Math.ceil((new Date(oldest.createdAt).getTime() + windowMs - Date.now()) / 1000))
      : Math.ceil(windowMs / 1000);
    throw new ApiError(
      429,
      'RATE_LIMITED',
      'Too many requests. Please slow down and try again shortly.',
      { retryAfterSeconds: retryAfterSec }
    );
  }

  await db.publicAction.create({ data: { bucket, key } });
}
