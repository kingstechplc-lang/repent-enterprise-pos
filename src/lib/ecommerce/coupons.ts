// Repent Enterprise — coupon codes (e-commerce Stage 7, advanced).
// Developed and Powered by KINGSTECH PLC.
//
// WHAT THIS MODULE OWNS:
//   - Coupon normalization + honest validation (window, minimum items total,
//     usage cap) and the discount computation against the ITEMS total only —
//     never against delivery fees, and never a browser-submitted amount.
//   - The ATOMIC redemption claim used inside the placement transaction: a
//     compare-and-set UPDATE on redeemedCount guards the usage cap across
//     concurrent placements (the same discipline as stock reservations), and
//     the redemption row (one per order, @unique) is the usage ledger.
//
// HONEST BOUNDARY (the Stage 6 zone contract, verbatim):
//   - The checkout preview ("apply code" → discounted total) is CONVENIENCE
//     only; placeOrderFromCart re-validates and re-claims the coupon at
//     placement. A code that dies between preview and placement gets the
//     honest error and the order is simply not placed.
//   - Editing or deleting a coupon NEVER rewrites a placed order's snapshots
//     (couponCode + discountAmount live on the order).
//
// MONEY RULES: everything integer pesewas. PERCENT coupons are basis points
// (500 = 5%, floor-rounded); FIXED coupons clamp to the items total so the
// discount can never exceed what the items cost.
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';

export const COUPON_TYPES = ['PERCENT', 'FIXED'] as const;
export type CouponType = (typeof COUPON_TYPES)[number];

export const MIN_PERCENT_BP = 100; // 1% — smaller slices are a mistake, not a discount
export const MAX_PERCENT_BP = 9900; // 99% — a coupon can never make an order free
export const MAX_FIXED_PESEWAS = 500_000; // GH₵ 5,000.00 — the same ceiling as delivery fees

/** Codes: 3–32 chars of A-Z, 0-9, dash, underscore. Input is uppercased. */
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidCouponCode(code: string): boolean {
  return CODE_RE.test(code);
}

export type CouponLike = {
  type: string;
  value: number;
  minOrderP: number;
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptions: number | null;
  redeemedCount: number;
  active: boolean;
};

/** The discount for an items total — integer pesewas, never above the total. */
export function computeCouponDiscount(coupon: CouponLike, itemsTotal: number): number {
  if (coupon.type === 'PERCENT') {
    const bp = Math.min(Math.max(coupon.value, 0), MAX_PERCENT_BP);
    return Math.min(itemsTotal, Math.floor((itemsTotal * bp) / 10_000));
  }
  // FIXED — clamp to the items total: never pay a customer to order.
  return Math.min(Math.max(coupon.value, 0), itemsTotal);
}

/** Honest human label for the applied discount ("5% off", "GH₵ 5.00 off"). */
export function couponDiscountLabel(coupon: CouponLike, symbol = 'GH₵'): string {
  return coupon.type === 'PERCENT'
    ? `${(coupon.value / 100).toFixed(coupon.value % 100 === 0 ? 0 : 2)}% off`
    : `${formatMoney(coupon.value, symbol)} off`;
}

/**
 * Validate a code against an items total — the PREVIEW + fast-fail path
 * (checkout "apply", placement pre-check). Window / cap / minimum are checked
 * honestly with a specific error for each. Returns the coupon + its discount.
 */
export async function validateCouponForOrder(
  orgId: string,
  rawCode: string,
  itemsTotal: number,
  opts: { db?: typeof db } = {}
): Promise<{ coupon: (CouponLike & { id: string; code: string }); discount: number }> {
  const client = opts.db ?? db;
  const code = normalizeCouponCode(rawCode);
  const coupon = await client.shopCoupon.findFirst({
    where: { orgId, code },
    select: {
      id: true, code: true, type: true, value: true, minOrderP: true,
      startsAt: true, endsAt: true, maxRedemptions: true, redeemedCount: true, active: true,
    },
  });
  if (!coupon) {
    throw new ApiError(404, 'COUPON_NOT_FOUND', 'That coupon code does not exist — please check the spelling.');
  }
  const now = new Date();
  if (!coupon.active) {
    throw new ApiError(400, 'COUPON_INACTIVE', 'That coupon is not available right now.');
  }
  if (coupon.startsAt && coupon.startsAt > now) {
    throw new ApiError(400, 'COUPON_NOT_STARTED', 'That coupon is not active yet — it starts later.');
  }
  if (coupon.endsAt && coupon.endsAt < now) {
    throw new ApiError(400, 'COUPON_EXPIRED', 'That coupon has expired.');
  }
  if (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions) {
    throw new ApiError(400, 'COUPON_EXHAUSTED', 'That coupon has reached its usage limit.');
  }
  if (itemsTotal < coupon.minOrderP) {
    throw new ApiError(
      400,
      'COUPON_MIN_ORDER',
      `That coupon needs a minimum items total of ${formatMoney(coupon.minOrderP, 'GH₵')} — your items total is ${formatMoney(itemsTotal, 'GH₵')}.`
    );
  }
  return { coupon, discount: computeCouponDiscount(coupon, itemsTotal) };
}

/**
 * The authoritative redemption claim — runs INSIDE the placement transaction
 * AFTER the lines are priced. Re-reads the coupon, re-checks the honest
 * boundaries, then advances redeemedCount with a single conditional UPDATE:
 * two concurrent placements can never both spend the last redemption.
 * Returns the snapshotted { code, discount }.
 */
export async function claimCouponRedemption(
  tx: Prisma.TransactionClient,
  orgId: string,
  rawCode: string,
  itemsTotal: number,
  order: { id: string; number: string; customerId: string | null }
): Promise<{ code: string; discount: number; couponId: string }> {
  const code = normalizeCouponCode(rawCode);
  if (!isValidCouponCode(code)) {
    throw new ApiError(400, 'COUPON_NOT_FOUND', 'That coupon code does not exist — please check the spelling.');
  }
  const coupon = await tx.shopCoupon.findFirst({
    where: { orgId, code },
    select: {
      id: true, code: true, type: true, value: true, minOrderP: true,
      startsAt: true, endsAt: true, maxRedemptions: true, redeemedCount: true, active: true,
    },
  });
  if (!coupon) {
    throw new ApiError(404, 'COUPON_NOT_FOUND', 'That coupon code does not exist — please check the spelling.');
  }
  const now = new Date();
  if (
    !coupon.active ||
    (coupon.startsAt && coupon.startsAt > now) ||
    (coupon.endsAt && coupon.endsAt < now) ||
    itemsTotal < coupon.minOrderP ||
    (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions)
  ) {
    // One honest message for every boundary — the code was valid at preview
    // time but the world moved; the order is not placed.
    throw new ApiError(409, 'COUPON_NO_LONGER_AVAILABLE', 'That coupon is no longer available — remove it or try another code.');
  }
  const discount = computeCouponDiscount(coupon, itemsTotal);

  // Atomic claim: active + under-cap in one conditional UPDATE. A race that
  // spends the last redemption makes the other placement fail honestly.
  const affected = await tx.$executeRaw`
    UPDATE "ShopCoupon"
    SET "redeemedCount" = "redeemedCount" + 1, "updatedAt" = now()
    WHERE "id" = ${coupon.id} AND "active" = true
      AND ("maxRedemptions" IS NULL OR "redeemedCount" < "maxRedemptions")`;
  if (affected !== 1) {
    throw new ApiError(409, 'COUPON_NO_LONGER_AVAILABLE', 'That coupon was just used up — remove it or try another code.');
  }

  await tx.shopCouponRedemption.create({
    data: {
      orgId,
      couponId: coupon.id,
      orderId: order.id,
      orderNumber: order.number,
      customerId: order.customerId,
      discount,
    },
  });

  return { code: coupon.code, discount, couponId: coupon.id };
}
