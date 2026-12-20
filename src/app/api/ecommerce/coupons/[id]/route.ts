// Repent Enterprise — admin COUPON item API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// PATCH  (ecommerce.catalog.manage) — partial update (code, type, value,
//        window, cap, active toggle, admin note). Same bounds as creation.
//        The code may be EDITED; placed orders keep their snapshots forever
//        and redemptions stay attributed to the same row.
// DELETE (ecommerce.catalog.manage) — remove the coupon. Placed orders keep
//        their couponCode + discountAmount snapshots (no FK, no rewrite);
//        the redemption rows die with the coupon (usage history is not
//        order history — the order itself never changes).
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';
import { COUPON_TYPES, MIN_PERCENT_BP, MAX_PERCENT_BP, MAX_FIXED_PESEWAS, isValidCouponCode, normalizeCouponCode } from '@/lib/ecommerce/coupons';

const patchSchema = z.object({
  code: z.string().trim().min(3).max(32).optional(),
  type: z.enum(COUPON_TYPES).optional(),
  value: z.coerce.number().int().min(1).optional(),
  minOrderP: z.coerce.number().int().min(0).max(MAX_FIXED_PESEWAS).optional(),
  startsAt: z.string().trim().max(40).optional().nullable(),
  endsAt: z.string().trim().max(40).optional().nullable(),
  maxRedemptions: z.coerce.number().int().min(1).max(1_000_000).optional().nullable(),
  active: z.boolean().optional(),
  note: z.string().trim().max(200).optional().nullable(),
});

function parseDate(raw: string | null | undefined): Date | null {
  if (!raw || raw.trim() === '') return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const input = validate(patchSchema, ctx.body);

  const existing = await db.shopCoupon.findFirst({ where: { id, orgId }, select: { id: true, code: true, type: true, redeemedCount: true } });
  if (!existing) throw new ApiError(404, 'COUPON_NOT_FOUND', 'That coupon was not found.');

  // Value bounds apply against the EFFECTIVE type (patched type when present,
  // otherwise the stored one) — a value-only PATCH still gets checked.
  if (input.value !== undefined) {
    const effectiveType = input.type ?? existing.type;
    if (effectiveType === 'PERCENT' && (input.value < MIN_PERCENT_BP || input.value > MAX_PERCENT_BP)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'A percentage coupon must be between 1% and 99%.');
    }
    if (effectiveType === 'FIXED' && input.value > MAX_FIXED_PESEWAS) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'A fixed discount cannot exceed GH₵ 5,000.00.');
    }
  }

  if (input.code !== undefined && input.code !== '') {
    const code = normalizeCouponCode(input.code);
    if (!isValidCouponCode(code)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Codes are 3–32 characters of letters, numbers, dashes or underscores.');
    }
    if (code !== existing.code) {
      const clash = await db.shopCoupon.findFirst({
        where: { orgId, code, id: { not: id } },
        select: { id: true },
      });
      if (clash) throw new ApiError(409, 'COUPON_CODE_TAKEN', `A coupon named “${code}” already exists — pick another code.`);
    }
    input.code = code;
  } else {
    delete input.code;
  }

  // A usage cap can never be edited below what has already been redeemed —
  // the ledger must stay able to reach the recorded reality.
  if (input.maxRedemptions !== undefined && input.maxRedemptions !== null && input.maxRedemptions < existing.redeemedCount) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `The cap cannot go below the ${existing.redeemedCount} redemption(s) already recorded.`
    );
  }

  const coupon = await db.shopCoupon.update({
    where: { id },
    data: {
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.value !== undefined ? { value: input.value } : {}),
      ...(input.minOrderP !== undefined ? { minOrderP: input.minOrderP } : {}),
      ...(input.startsAt !== undefined ? { startsAt: parseDate(input.startsAt) } : {}),
      ...(input.endsAt !== undefined ? { endsAt: parseDate(input.endsAt) } : {}),
      ...(input.maxRedemptions !== undefined ? { maxRedemptions: input.maxRedemptions } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.note !== undefined ? { note: input.note && input.note !== '' ? input.note : null } : {}),
    },
    select: {
      id: true, code: true, type: true, value: true, minOrderP: true,
      startsAt: true, endsAt: true, maxRedemptions: true, redeemedCount: true, active: true, note: true, createdAt: true,
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.coupon.updated',
    entityType: 'ShopCoupon',
    entityId: id,
    meta: {
      code: coupon.code,
      active: coupon.active,
      changed: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined),
    },
  });

  return coupon;
});

export const DELETE = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const existing = await db.shopCoupon.findFirst({ where: { id, orgId }, select: { id: true, code: true } });
  if (!existing) throw new ApiError(404, 'COUPON_NOT_FOUND', 'That coupon was not found.');

  await db.shopCoupon.delete({ where: { id } });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.coupon.deleted',
    entityType: 'ShopCoupon',
    entityId: id,
    meta: { code: existing.code },
  });

  return { deleted: true, code: existing.code };
});
