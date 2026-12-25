// Repent Enterprise — online-shop gateway payment helpers (e-commerce Stage 5).
// Developed and Powered by KINGSTECH PLC.
//
// The customer-facing half of the Stage 5 payment flow. The settlement half
// (verified finalization, exactly-once) lives in src/lib/payments/gateway.ts
// next to its POS sibling — this module never settles anything itself.
//
// WHAT THIS MODULE OWNS:
//   - The per-order PAYMENT TOKEN capability: ShopOrder.paymentToken stores
//     ONLY the sha256 of a random 32-byte token (the same at-rest pattern as
//     staff/customer sessions and reset tokens). The raw token is shown ONCE
//     in the guest thank-you URL (?pt=…) and unlocks exactly two actions on
//     that one order: starting a hosted-checkout attempt and polling its
//     status. Sequential order numbers stay unenumerable — a number without
//     its token renders the generic thank-you card and nothing more.
//   - Account-scoped access: a signed-in customer may pay/poll their OWN
//     orders with the shop session alone (customerId-scoped — someone else's
//     order number simply does not exist, 404, never an oracle).
//   - The PUBLIC payment-state projection: storefront-safe fields only — no
//     internal ids, no gateway internals, no staff data.
//
// SECURITY CONTRACT (Stage 0 audit §17 lineage):
//   - The browser NEVER submits an amount: the attempt amount is ALWAYS the
//     server-recorded order total — items + snapshotted delivery fee (integer
//     pesewas).
//   - The online shop uses Paystack HOSTED CHECKOUT ONLY. The direct MoMo
//     charge API (push prompts to arbitrary phones) stays cashier-mediated
//     at the POS — a public endpoint must never become a push-prompt cannon.
//   - All public endpoints are DB-rate-limited (PublicAction ledger).
import { randomBytes, createHash } from 'crypto';
import { db } from '@/lib/db';
import { GATEWAY_PENDING_STATUSES } from '@/lib/payments/gateway';
import { paystackConfigured } from '@/lib/paystack';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';

// Stage 6 — THE single source of truth for what a customer PAYS for an order:
// the pure line-sum itemsTotal plus the snapshotted delivery-fee (0 = pickup
// / fee quoted on the call) minus the snapshotted coupon discount (Stage 7,
// 0 = none; clamped so it can never push a total below zero). Every money
// surface (Paystack attempt, SMS, notifications, account history, admin
// queue/detail, analytics) derives from this — never re-add ad-hoc math.
export function shopOrderTotal(o: { itemsTotal: number; deliveryFee?: number | null; discountAmount?: number | null; promotionDiscount?: number | null }): number {
  return Math.max(
    0,
    Math.round(o.itemsTotal) +
      Math.max(0, Math.round(o.deliveryFee ?? 0)) -
      Math.max(0, Math.round(o.discountAmount ?? 0)) -
      // Task 57 — snapshotted storewide promotion savings (0 on orders
      // placed before the field existed).
      Math.max(0, Math.round(o.promotionDiscount ?? 0))
  );
}

// Hub (ORD-000007), branch (ORD-TMA-000001) AND the Task 48 merchant-unique
// form (REP-ORD000013-2026) order-number shapes — shape only, never an
// enumeration oracle. Old orders keep their original numbers forever.
export const SHOP_ORDER_NUMBER_RE = /^(?:ORD(?:-[A-Z0-9]{1,8})?-[0-9]{4,10}|[A-Z0-9]{2,8}-ORD[0-9]{4,10}-[0-9]{4})$/;

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** Mint a fresh payment capability: raw token (shown once) + sha256 (stored). */
export function mintPaymentToken(): { raw: string; tokenHash: string } {
  const raw = randomBytes(32).toString('hex');
  return { raw, tokenHash: hashToken(raw) };
}

/** Storefront-safe subset of a payable order (used by the public endpoints). */
export type PayableShopOrder = {
  id: string;
  orgId: string;
  number: string;
  status: string;
  fulfilment: string;
  paymentMethod: string;
  paymentStatus: string;
  itemsTotal: number;
  deliveryFee: number; // Stage 6 snapshot — 0 = no zone rate on this order
  discountAmount: number; // Stage 7 snapshot — 0 = no coupon applied
  promotionDiscount: number; // Task 57 snapshot — 0 = no storewide promo applied
  promotionsApplied: string | null; // Task 57 snapshot — JSON [{name, line, discount}]
  couponCode: string | null; // Stage 7 snapshot — the applied code, for the payment panel copy
  branchId: string | null;
  customerEmail: string | null;
  customerName: string;
  customerPhone: string;
};

const PAYABLE_SELECT = {
  id: true,
  orgId: true,
  number: true,
  status: true,
  fulfilment: true,
  paymentMethod: true,
  paymentStatus: true,
  itemsTotal: true,
  deliveryFee: true,
  discountAmount: true,
  promotionDiscount: true, // Task 57 — storewide promo savings snapshot
  promotionsApplied: true,
  couponCode: true,
  branchId: true,
  customerEmail: true,
  customerName: true,
  customerPhone: true,
} as const;

/** Token path (guests): order number + raw token → the payable order, or null. */
export async function findShopOrderForPayment(
  orgId: string,
  number: string,
  rawToken: string
): Promise<PayableShopOrder | null> {
  if (!SHOP_ORDER_NUMBER_RE.test(number)) return null;
  const token = rawToken.trim();
  if (!token || token.length < 32 || token.length > 128) return null;
  return db.shopOrder.findFirst({
    where: { orgId, number, paymentToken: hashToken(token) },
    select: PAYABLE_SELECT,
  });
}

/** Session path (signed-in): the customer's OWN order — 404-style null, never an oracle. */
export async function findAccountShopOrderForPayment(
  orgId: string,
  customerId: string,
  number: string
): Promise<PayableShopOrder | null> {
  if (!SHOP_ORDER_NUMBER_RE.test(number)) return null;
  return db.shopOrder.findFirst({
    where: { orgId, number, customerId },
    select: PAYABLE_SELECT,
  });
}

/** The order's latest gateway attempt (internal read — includes the URL). */
export async function latestShopAttempt(orderId: string) {
  return db.gatewayPayment.findFirst({
    where: { shopOrderId: orderId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      failureReason: true,
      expiresAt: true,
      createdAt: true,
      amount: true,
      authorizationUrl: true,
    },
  });
}

/** True while the order holds an unexpired live attempt (blocks new ones). */
export async function hasLiveShopAttempt(orderId: string): Promise<boolean> {
  const live = await db.gatewayPayment.findFirst({
    where: { shopOrderId: orderId, status: { in: [...GATEWAY_PENDING_STATUSES] } },
    select: { id: true },
  });
  return live !== null;
}

/**
 * The PUBLIC payment-state projection rendered by the thank-you page and
 * polled by its island. Storefront-safe fields only: what was paid, whether
 * payment is still possible, and what the latest attempt did. Authorization
 * URLs only exist while an attempt is live — a terminal attempt exposes none.
 */
export async function getPublicPaymentState(order: PayableShopOrder) {
  // Task 74: every caller of this PUBLIC projection (thank-you page render,
  // account order page, status polls) runs OUTSIDE the authenticated route()
  // wrapper — load the merged gateway-credential view before the canPay /
  // onlineEnabled flags so a dashboard-configured gateway is honest here on
  // EVERY instance (cached per TTL window; env-only on DB failure).
  await ensureIntegrationCredentials(order.orgId);
  const attemptRow = await latestShopAttempt(order.id);
  const live = !!attemptRow && GATEWAY_PENDING_STATUSES.includes(attemptRow.status as any);

  const canPay =
    paystackConfigured() &&
    order.paymentStatus === 'UNPAID' &&
    (order.status === 'PENDING' || order.status === 'CONFIRMED');

  return {
    order: {
      number: order.number,
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      fulfilment: order.fulfilment,
      itemsTotal: order.itemsTotal,
      deliveryFee: order.deliveryFee,
      discountAmount: order.discountAmount,
      promotionDiscount: order.promotionDiscount, // Task 57
      couponCode: order.couponCode,
      // Stage 6/7: the payable amount — items plus the snapshotted zone fee
      // minus the snapshotted coupon discount and the Task 57 promotion
      // savings (shopOrderTotal).
      total: shopOrderTotal(order),
    },
    attempt: attemptRow
      ? {
          status: attemptRow.status,
          failureReason: attemptRow.failureReason,
          expiresAt: attemptRow.expiresAt,
          amount: attemptRow.amount,
          // Only while live — resuming the hosted page is safe; a terminal
          // attempt's URL is Paystack history, not a re-entry point we hand out.
          authorizationUrl: live ? attemptRow.authorizationUrl : null,
        }
      : null,
    liveAttempt: live ? true : false,
    canPay: canPay && !live,
    onlineEnabled: paystackConfigured(),
  };
}
