// Repent Enterprise — DB-backed rate limiter for SENSITIVE PUBLIC MUTATIONS
// (e-commerce Stage 3). Developed and Powered by KINGSTECH PLC.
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
//   PUBLIC_AUTH_RATE_LIMIT_MAX          default 10  per 10 min (register/login/recover/reset — Stage 4)
import { createHash } from 'crypto';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';

export const PUBLIC_ACTION_BUCKETS = ['public.shop.cart', 'public.shop.order', 'public.shop.auth', 'public.shop.payment', 'public.shop.payment-status', 'public.shop.coupon', 'public.shop.review', 'public.shop.return', 'public.shop.order-cancel', 'public.site.contact', 'public.site.subscribe'] as const;
export type PublicActionBucket = (typeof PUBLIC_ACTION_BUCKETS)[number];

const WINDOW_MS = {
  'public.shop.cart': 5 * 60_000,
  'public.shop.order': 10 * 60_000,
  'public.shop.auth': 10 * 60_000,
  'public.shop.payment': 10 * 60_000,
  'public.shop.payment-status': 10 * 60_000,
  'public.shop.coupon': 5 * 60_000, // Stage 7 code checking — codes must not be brute-forceable
  'public.shop.review': 10 * 60_000, // Stage 7 review submissions
  'public.shop.return': 10 * 60_000, // Stage 7 return requests
  'public.shop.order-cancel': 10 * 60_000, // Task 61 customer self-cancellations
  'public.site.contact': 10 * 60_000, // Task 83 — public contact-form submissions
  'public.site.subscribe': 10 * 60_000, // Task 83 — public newsletter sign-ups
} as const;

const DEFAULT_MAX: Record<PublicActionBucket, number> = {
  'public.shop.cart': 60,
  'public.shop.order': 5,
  'public.shop.auth': 10,
  'public.shop.payment': 6,
  'public.shop.payment-status': 180,
  'public.shop.coupon': 20,
  'public.shop.review': 10,
  'public.shop.return': 5,
  'public.shop.order-cancel': 5, // Task 61 — a customer cancels their own orders sparingly
  'public.site.contact': 5, // Task 83 — contact form: sparing by design
  'public.site.subscribe': 12, // Task 83 — subscribe: generous (harmless, self-upserting)
};

const ENV_NAME: Record<PublicActionBucket, string> = {
  'public.shop.cart': 'PUBLIC_CART_RATE_LIMIT_MAX',
  'public.shop.order': 'PUBLIC_ORDER_RATE_LIMIT_MAX',
  'public.shop.auth': 'PUBLIC_AUTH_RATE_LIMIT_MAX',
  'public.shop.payment': 'PUBLIC_PAYMENT_RATE_LIMIT_MAX',
  'public.shop.payment-status': 'PUBLIC_PAYMENT_STATUS_RATE_LIMIT_MAX',
  'public.shop.coupon': 'PUBLIC_COUPON_RATE_LIMIT_MAX',
  'public.shop.review': 'PUBLIC_REVIEW_RATE_LIMIT_MAX',
  'public.shop.return': 'PUBLIC_RETURN_RATE_LIMIT_MAX',
  'public.shop.order-cancel': 'PUBLIC_ORDER_CANCEL_RATE_LIMIT_MAX',
  'public.site.contact': 'SITE_CONTACT_RATE_LIMIT_MAX',
  'public.site.subscribe': 'SITE_SUBSCRIBE_RATE_LIMIT_MAX',
};

function envMax(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw || raw.trim() === '') return fallback;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function publicActionBudget(bucket: PublicActionBucket): { max: number; windowMs: number } {
  return { max: envMax(ENV_NAME[bucket], DEFAULT_MAX[bucket]), windowMs: WINDOW_MS[bucket] };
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

// ---- Stage 4: per-ACCOUNT login lockout ----------------------------------
// Failed storefront logins are counted per (org, email) in the SAME PublicAction
// ledger — the key is the sha256 of "orgId:email" so the infra table never
// stores personal data (the same honesty rule the cart/IP keys follow). The
// lockout mirrors the staff login policy: 5 failures in 15 minutes freeze the
// account for the window, recorded regardless of outcome for audit symmetry.
export const LOGINFAIL_BUCKET = 'public.shop.loginfail';
const LOGINFAIL_WINDOW_MS = 15 * 60_000;
export const LOGINFAIL_MAX = 5;

export function loginFailKey(orgId: string, email: string): string {
  return `sha256:${createHash('sha256').update(`${orgId}:${email}`).digest('hex')}`;
}

export async function countLoginFailures(key: string): Promise<number> {
  const since = new Date(Date.now() - LOGINFAIL_WINDOW_MS);
  return db.publicAction.count({ where: { bucket: LOGINFAIL_BUCKET, key, createdAt: { gte: since } } });
}

export async function recordLoginFailure(key: string): Promise<void> {
  await db.publicAction.create({ data: { bucket: LOGINFAIL_BUCKET, key } });
  await db.publicAction.deleteMany({
    where: { bucket: LOGINFAIL_BUCKET, createdAt: { lt: new Date(Date.now() - LOGINFAIL_WINDOW_MS * 4) } },
  });
}
