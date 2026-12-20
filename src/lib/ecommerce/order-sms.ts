// Repent Enterprise — customer order lifecycle SMS (Task 48, owner request).
// Developed and Powered by KINGSTECH PLC.
//
// "Customer can get notified with their order and delivery details on SMS;
//  admin can set/manage this feature."
//
// DESIGN
//   - Every placed order's customer gets an SMS at each lifecycle step —
//     PLACED / CONFIRMED / READY / COMPLETED / CANCELLED — sent to the phone
//     number THE CUSTOMER gave on the order (already Ghana-normalized at
//     placement; re-normalized defensively here).
//   - ADMIN-MANAGED: a master switch + per-event toggles live in the
//     'customer_sms' Setting row, edited from Administration → Notifications
//     → Customer Order SMS. OFF by default — the owner opts in.
//   - HONEST boundary: until SMS_API_KEY + SMS_SENDER_ID exist the gateway
//     reports NOT_CONFIGURED; nothing is sent, and every attempt is
//     audit-logged (action 'ecommerce.order.customer_sms') with the real
//     outcome so the owner can see exactly what the feature would do.
//   - NEVER-THROW + exactly-once by construction: every hook fires only
//     AFTER the lifecycle transition has committed (the state machine itself
//     guarantees each step happens at most once per order).
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { sendSms, smsConfigured } from '@/lib/sms';

export const CUSTOMER_SMS_EVENTS = ['PLACED', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type CustomerSmsEvent = (typeof CUSTOMER_SMS_EVENTS)[number];

export type CustomerSmsConfig = {
  enabled: boolean;
  events: Record<CustomerSmsEvent, boolean>;
};

export const CUSTOMER_SMS_EVENT_LABELS: Record<CustomerSmsEvent, string> = {
  PLACED: 'Order placed',
  CONFIRMED: 'Order confirmed',
  READY: 'Ready / out for delivery',
  COMPLETED: 'Order completed',
  CANCELLED: 'Order cancelled',
};

const DEFAULT_CONFIG: CustomerSmsConfig = {
  enabled: false, // the admin opts in — no customer is ever texted by default
  events: { PLACED: true, CONFIRMED: true, READY: true, COMPLETED: true, CANCELLED: true },
};

/** Reads + sanitizes the 'customer_sms' Setting row into a typed config. */
export async function getCustomerSmsConfig(orgId: string): Promise<CustomerSmsConfig> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'customer_sms' } } });
  let raw: Record<string, unknown> = {};
  if (row) {
    try { const v = JSON.parse(row.value); if (v && typeof v === 'object') raw = v as Record<string, unknown>; } catch { raw = {}; }
  }
  const events = {} as Record<CustomerSmsEvent, boolean>;
  for (const ev of CUSTOMER_SMS_EVENTS) {
    const stored = raw.events && typeof raw.events === 'object' ? (raw.events as Record<string, unknown>)[ev] : undefined;
    events[ev] = typeof stored === 'boolean' ? stored : DEFAULT_CONFIG.events[ev];
  }
  return { enabled: raw.enabled === true, events };
}

type OrderForSms = {
  number: string;
  customerPhone: string;
  fulfilment: string;
  address: string | null;
  itemsTotal: number;
  deliveryFee: number;
  deliveryZoneName: string | null;
  cancelReason: string | null;
  branchName: string | null;
  couponCode: string | null;
  discountAmount: number;
  promotionDiscount: number; // Task 57 — storewide promo savings snapshot
  promotionsApplied: string | null; // Task 57 — JSON snapshot for the promo names
};

function buildMessage(orgName: string, kind: CustomerSmsEvent, o: OrderForSms, symbol: string): string {
  // Stage 6/7: every amount a customer sees is the PAYABLE total — items
  // plus the snapshotted delivery-fee, minus the snapshotted coupon discount
  // and the Task 57 storewide-promotion savings (shopOrderTotal's math).
  const fee = Math.max(0, Math.round(o.deliveryFee || 0));
  const discount = Math.max(0, Math.round(o.discountAmount || 0));
  const promo = Math.max(0, Math.round(o.promotionDiscount || 0));
  const total = `${symbol} ${((o.itemsTotal + fee - discount - promo) / 100).toFixed(2)}`;
  const feeNote = fee > 0 ? ` (incl. ${symbol} ${(fee / 100).toFixed(2)} delivery)` : '';
  const discountNote = o.couponCode && discount > 0 ? ` Coupon ${o.couponCode} saved you ${symbol} ${(discount / 100).toFixed(2)}.` : '';
  const promoNames = (() => {
    try {
      const parsed = o.promotionsApplied ? JSON.parse(o.promotionsApplied) : [];
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.filter((p) => p && typeof p.name === 'string').map((p) => p.name))];
    } catch {
      return [];
    }
  })();
  const promoNote = promo > 0 ? ` Promotions (${promoNames.join(', ') || 'storewide offers'}) saved you ${symbol} ${(promo / 100).toFixed(2)}.` : '';
  const n = o.number;
  switch (kind) {
    case 'PLACED':
      return `${orgName}: Order ${n} received — ${total}${feeNote}.${discountNote}${promoNote} We will call you shortly to confirm. Thank you!`;
    case 'CONFIRMED':
      return o.fulfilment === 'DELIVERY'
        ? `${orgName}: Order ${n} (${total}) is confirmed for delivery${o.deliveryZoneName ? ` to ${o.deliveryZoneName}` : ''}. We will call you to arrange delivery to your address.`
        : `${orgName}: Order ${n} (${total}) is confirmed${o.branchName ? ` — collect at ${o.branchName}` : ''}. We will call you to arrange pickup.`;
    case 'READY':
      return o.fulfilment === 'DELIVERY'
        ? `${orgName}: Order ${n} is out for delivery. Please keep your phone within reach.`
        : `${orgName}: Order ${n} is ready for pickup${o.branchName ? ` at ${o.branchName}` : ''}. See you soon!`;
    case 'COMPLETED':
      return `${orgName}: Order ${n} is completed — thank you for shopping with us!`;
    case 'CANCELLED':
      return `${orgName}: Order ${n} was cancelled${o.cancelReason ? ` (${o.cancelReason.slice(0, 100)})` : ''}. Contact us if you have questions.`;
  }
}

/**
 * Send the lifecycle SMS for an order step. Loads its own order data; safe to
 * call from ANY committed-transition context; NEVER throws and NEVER blocks
 * the business flow with anything worse than one bounded gateway round-trip.
 */
export async function sendOrderSmsByOrderId(orgId: string, orderId: string, kind: CustomerSmsEvent): Promise<void> {
  try {
    const cfg = await getCustomerSmsConfig(orgId);
    if (!cfg.enabled || !cfg.events[kind]) return; // the admin's choice — silent skip

    const [row, org] = await Promise.all([
      db.shopOrder.findUnique({
        where: { id: orderId },
        select: {
          number: true, customerPhone: true, fulfilment: true, address: true,
          itemsTotal: true, deliveryFee: true, deliveryZoneName: true, cancelReason: true,
          couponCode: true, discountAmount: true,
          promotionDiscount: true, promotionsApplied: true,
          branch: { select: { name: true } },
        },
      }),
      db.organization.findUnique({ where: { id: orgId }, select: { name: true, currencySymbol: true } }),
    ]);
    if (!row) return;

    const message = buildMessage(
      org?.name ?? 'Repent Enterprise',
      kind,
      {
        number: row.number,
        customerPhone: row.customerPhone,
        fulfilment: row.fulfilment,
        address: row.address,
        itemsTotal: row.itemsTotal,
        deliveryFee: row.deliveryFee,
        deliveryZoneName: row.deliveryZoneName,
        cancelReason: row.cancelReason,
        branchName: row.branch?.name ?? null,
        couponCode: row.couponCode,
        discountAmount: row.discountAmount,
        promotionDiscount: row.promotionDiscount,
        promotionsApplied: row.promotionsApplied,
      },
      org?.currencySymbol || 'GH₵',
    );

    const result = await sendSms({ to: row.customerPhone, message });
    await audit({
      orgId,
      action: 'ecommerce.order.customer_sms',
      entityType: 'ShopOrder',
      entityId: orderId,
      outcome: result.status === 'SENT' ? 'SUCCESS' : 'FAILURE',
      reason: result.status === 'SENT'
        ? undefined
        : `${result.status}${result.error ? `: ${result.error}` : ''}${smsConfigured() ? '' : ' — set SMS_API_KEY + SMS_SENDER_ID to arm the gateway'}`,
      meta: { number: row.number, event: kind, recipient: result.recipient ?? undefined },
    });
  } catch (err: any) {
    // Absolute safety net: a customer-SMS failure must never break the caller.
    console.error(`[order-sms] ${kind} dispatch failed:`, err?.message ?? err);
  }
}
