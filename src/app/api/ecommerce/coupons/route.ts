// Repent Enterprise — admin COUPONS API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// GET  (ecommerce.catalog.view)  /api/ecommerce/coupons — every coupon of
//       this org (active AND paused), newest first — the management list.
// POST (ecommerce.catalog.manage) — create a coupon. Codes are unique per org
//       (case-insensitively checked here; the DB @@unique backs it up).
//
// MONEY CONTRACT: PERCENT coupons are basis points (100–9900 = 1–99%, never
//   a free order); FIXED coupons are integer pesewas clamped to the items
//   total at redemption (never free money). minOrderP is a minimum ITEMS
//   total in pesewas. Every write is audit-logged.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';
import { COUPON_TYPES, MIN_PERCENT_BP, MAX_PERCENT_BP, MAX_FIXED_PESEWAS, isValidCouponCode, normalizeCouponCode } from '@/lib/ecommerce/coupons';

const postSchema = z
  .object({
    code: z.string().trim().min(3).max(32),
    type: z.enum(COUPON_TYPES),
    value: z.coerce.number().int().min(1),
    minOrderP: z.coerce.number().int().min(0).max(MAX_FIXED_PESEWAS).default(0),
    startsAt: z.string().trim().max(40).optional().nullable(),
    endsAt: z.string().trim().max(40).optional().nullable(),
    maxRedemptions: z.coerce.number().int().min(1).max(1_000_000).optional().nullable(),
    active: z.boolean().default(true),
    note: z.string().trim().max(200).optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'PERCENT' && (v.value < MIN_PERCENT_BP || v.value > MAX_PERCENT_BP)) {
      ctx.addIssue({ code: 'custom', message: 'A percentage coupon must be between 1% and 99%.' });
    }
    if (v.type === 'FIXED' && v.value > MAX_FIXED_PESEWAS) {
      ctx.addIssue({ code: 'custom', message: 'A fixed discount cannot exceed GH₵ 5,000.00.' });
    }
    const parse = (raw?: string | null) => {
      if (!raw || raw.trim() === '') return null;
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    const start = parse(v.startsAt);
    const end = parse(v.endsAt);
    if (start === undefined || end === undefined) {
      ctx.addIssue({ code: 'custom', message: 'The coupon window dates are not valid.' });
    } else if (start && end && start >= end) {
      ctx.addIssue({ code: 'custom', message: 'The coupon window must start before it ends.' });
    }
  });

function parseDate(raw: string | null | undefined): Date | null {
  if (!raw || raw.trim() === '') return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const coupons = await db.shopCoupon.findMany({
    where: { orgId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, code: true, type: true, value: true, minOrderP: true,
      startsAt: true, endsAt: true, maxRedemptions: true, redeemedCount: true,
      active: true, note: true, createdAt: true,
    },
  });
  return { items: coupons };
});

export const POST = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(postSchema, ctx.body);
  const code = normalizeCouponCode(data.code);
  if (!isValidCouponCode(code)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Codes are 3–32 characters of letters, numbers, dashes or underscores.');
  }
  const clash = await db.shopCoupon.findFirst({ where: { orgId, code }, select: { id: true } });
  if (clash) {
    throw new ApiError(409, 'COUPON_CODE_TAKEN', `A coupon named “${code}” already exists — pick another code.`);
  }
  const coupon = await db.shopCoupon.create({
    data: {
      orgId,
      code,
      type: data.type,
      value: data.value,
      minOrderP: data.minOrderP,
      startsAt: parseDate(data.startsAt),
      endsAt: parseDate(data.endsAt),
      maxRedemptions: data.maxRedemptions ?? null,
      active: data.active,
      note: data.note && data.note !== '' ? data.note : null,
    },
    select: {
      id: true, code: true, type: true, value: true, minOrderP: true,
      startsAt: true, endsAt: true, maxRedemptions: true, redeemedCount: true, active: true, note: true, createdAt: true,
    },
  });
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.coupon.created',
    entityType: 'ShopCoupon',
    entityId: coupon.id,
    meta: { code, type: coupon.type, value: coupon.value, minOrderP: coupon.minOrderP, active: coupon.active, maxRedemptions: coupon.maxRedemptions ?? undefined },
  });
  return coupon;
});
