// Repent Enterprise — customer order lifecycle notifications (Task 48, owner
// request; Task 81 upgrade). Developed and Powered by KINGSTECH PLC.
//
// "Customer can get notified with their order and delivery details on SMS;
//  admin can set/manage this feature." Task 81 adds the EMAIL channel with
// the same admin-managed opt-in pattern.
//
// DESIGN
//   - Every placed order's customer gets notified at each lifecycle step —
//     PLACED / CONFIRMED / READY / COMPLETED / CANCELLED — on the channels
//     THE ADMIN enabled, to the contact details THE CUSTOMER gave on the
//     order (already Ghana-normalized at placement; re-normalized
//     defensively).
//   - ADMIN-MANAGED: master switches + per-event toggles live in the
//     'customer_sms' Setting row (SMS: Task 48 shape, unchanged; email:
//     Task 81 additions), edited from Settings → Notifications → Customer
//     Order Notifications and Communication → Automation. OFF by default —
//     the owner opts in.
//   - Task 81: sends are ENQUEUED through the durable outbox (never block a
//     committed order transition on a provider round-trip), with delivery
//     retries, honest history (Communication → SMS / Email) and idempotency
//     keys so a retried transition can never double-send.
//   - NEVER-THROW: every hook fires only AFTER the lifecycle transition has
//     committed (the state machine itself guarantees each step happens at
//     most once per order).
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { smsConfigured } from '@/lib/sms';
import { smtpConfigured } from '@/lib/email';
import { enqueueSms, enqueueEmail } from '@/lib/comms/engine';
import { resolveTemplate, commsEmailEnvelope } from '@/lib/comms/templates';
import { renderTemplate } from '@/lib/comms/types';

export const CUSTOMER_SMS_EVENTS = ['PLACED', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type CustomerSmsEvent = (typeof CUSTOMER_SMS_EVENTS)[number];

export type CustomerSmsConfig = {
  enabled: boolean;
  events: Record<CustomerSmsEvent, boolean>;
  /** Task 81 — the email channel: same per-event opt-in shape. */
  emailEnabled: boolean;
  emailEvents: Record<CustomerSmsEvent, boolean>;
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
  emailEnabled: false,
  emailEvents: { PLACED: true, CONFIRMED: true, READY: true, COMPLETED: true, CANCELLED: true },
};

/** Reads + sanitizes the 'customer_sms' Setting row into a typed config. */
export async function getCustomerSmsConfig(orgId: string): Promise<CustomerSmsConfig> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'customer_sms' } } });
  let raw: Record<string, unknown> = {};
  if (row) {
    try { const v = JSON.parse(row.value); if (v && typeof v === 'object') raw = v as Record<string, unknown>; } catch { raw = {}; }
  }
  const readEvents = (key: string, dflt: Record<CustomerSmsEvent, boolean>): Record<CustomerSmsEvent, boolean> => {
    const events = {} as Record<CustomerSmsEvent, boolean>;
    const stored = raw[key] && typeof raw[key] === 'object' ? (raw[key] as Record<string, unknown>) : null;
    for (const ev of CUSTOMER_SMS_EVENTS) {
      const v = stored ? stored[ev] : undefined;
      events[ev] = typeof v === 'boolean' ? v : dflt[ev];
    }
    return events;
  };
  return {
    enabled: raw.enabled === true,
    events: readEvents('events', DEFAULT_CONFIG.events),
    emailEnabled: raw.emailEnabled === true,
    emailEvents: readEvents('emailEvents', DEFAULT_CONFIG.emailEvents),
  };
}

type OrderForSms = {
  number: string;
  customerPhone: string;
  customerEmail: string | null;
  customerName: string | null;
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

/** The short human heading for an email subject / in-app copy. */
function eventHeading(kind: CustomerSmsEvent): string {
  switch (kind) {
    case 'PLACED': return 'order received';
    case 'CONFIRMED': return 'confirmed';
    case 'READY': return 'ready';
    case 'COMPLETED': return 'completed';
    case 'CANCELLED': return 'cancelled';
  }
}

/**
 * Queue the lifecycle notifications for an order step. Loads its own order
 * data; safe to call from ANY committed-transition context; NEVER throws
 * and NEVER blocks the business flow — everything after the read is a
 * durable enqueue.
 */
export async function sendOrderSmsByOrderId(orgId: string, orderId: string, kind: CustomerSmsEvent): Promise<void> {
  try {
    const cfg = await getCustomerSmsConfig(orgId);
    const wantSms = cfg.enabled && cfg.events[kind];
    const wantEmail = cfg.emailEnabled && cfg.emailEvents[kind];
    if (!wantSms && !wantEmail) return; // the admin's choice — silent skip

    const [row, org] = await Promise.all([
      db.shopOrder.findUnique({
        where: { id: orderId },
        select: {
          number: true, customerPhone: true, customerEmail: true, customerName: true, fulfilment: true, address: true,
          itemsTotal: true, deliveryFee: true, deliveryZoneName: true, cancelReason: true,
          couponCode: true, discountAmount: true,
          promotionDiscount: true, promotionsApplied: true,
          branch: { select: { name: true } },
        },
      }),
      db.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } }),
    ]);
    if (!row) return;

    const orgName = org?.name ?? 'Repent Enterprise';
    const symbol = org?.currencySymbol || 'GH₵';
    const order: OrderForSms = {
      number: row.number,
      customerPhone: row.customerPhone,
      customerEmail: row.customerEmail,
      customerName: row.customerName,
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
    };

    let smsQueued = 0;
    if (wantSms) {
      // Template resolution keeps admin edits authoritative; the Task 48 copy
      // is the built-in default (ORDER_PLACED_SMS … ORDER_CANCELLED_SMS).
      const code = `ORDER_${kind}_SMS` as const;
      const tpl = await resolveTemplate(orgId, 'SMS', code);
      const text = tpl.body
        ? renderTemplate(tpl.body, {
            orgName, number: order.number,
            total: `${symbol} ${((order.itemsTotal + Math.max(0, Math.round(order.deliveryFee || 0)) - Math.max(0, Math.round(order.discountAmount || 0)) - Math.max(0, Math.round(order.promotionDiscount || 0))) / 100).toFixed(2)}`,
            feeNote: Math.max(0, Math.round(order.deliveryFee || 0)) > 0 ? ` (incl. ${symbol} ${(Math.max(0, Math.round(order.deliveryFee || 0)) / 100).toFixed(2)} delivery)` : '',
            discountNote: order.couponCode && order.discountAmount > 0 ? ` Coupon ${order.couponCode} saved you ${symbol} ${(Math.max(0, Math.round(order.discountAmount)) / 100).toFixed(2)}.` : '',
            promoNote: order.promotionDiscount > 0 ? ` Promotions saved you ${symbol} ${(Math.max(0, Math.round(order.promotionDiscount)) / 100).toFixed(2)}.` : '',
            confirmNote: order.fulfilment === 'DELIVERY'
              ? (order.deliveryZoneName ? ` for delivery to ${order.deliveryZoneName}` : ' for delivery')
              : (order.branchName ? ` — collect at ${order.branchName}` : ''),
            arrangement: order.fulfilment === 'DELIVERY' ? 'delivery' : 'pickup',
            readyNote: order.fulfilment === 'DELIVERY' ? 'out for delivery. Please keep your phone within reach' : `ready for pickup${order.branchName ? ` at ${order.branchName}` : ''}`,
            cancelReasonNote: order.cancelReason ? ` (${order.cancelReason.slice(0, 100)})` : '',
          })
        : buildMessage(orgName, kind, order, symbol);
      const r = await enqueueSms({
        orgId,
        to: order.customerPhone,
        message: text,
        category: 'ORDER_LIFECYCLE',
        recipientName: order.customerName,
        idempotencyKey: `order-lifecycle:${orderId}:sms:${kind}`,
        refs: { orderId },
      });
      if (r.id && !r.duplicate) smsQueued += 1;
    }

    let emailQueued = 0;
    if (wantEmail && order.customerEmail) {
      const tpl = await resolveTemplate(orgId, 'EMAIL', 'ORDER_LIFECYCLE_EMAIL');
      if (tpl.body && tpl.subject) {
        const text = buildMessage(orgName, kind, order, symbol);
        const bodyHtml = tpl.body.includes('{{bodyHtml}}')
          ? renderTemplate(tpl.body, { bodyHtml: `<p style="margin:0 0 10px;">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` })
          : `<p style="margin:0 0 10px;">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
        const r = await enqueueEmail({
          orgId,
          to: order.customerEmail,
          subject: renderTemplate(tpl.subject, { number: order.number, heading: eventHeading(kind) }),
          text,
          html: commsEmailEnvelope(org ?? { name: orgName }, { title: renderTemplate(tpl.subject, { number: order.number, heading: eventHeading(kind) }), bodyHtml, reference: order.number }),
          category: 'ORDER_LIFECYCLE',
          toName: order.customerName,
          idempotencyKey: `order-lifecycle:${orderId}:email:${kind}`,
          refs: { orderId },
        });
        if (r.id && !r.duplicate) emailQueued += 1;
      }
    }

    await audit({
      orgId,
      action: 'ecommerce.order.customer_sms',
      entityType: 'ShopOrder',
      entityId: orderId,
      outcome: smsQueued + emailQueued > 0 ? 'SUCCESS' : 'FAILURE',
      reason: smsQueued + emailQueued > 0
        ? undefined
        : `nothing queued (sms ${wantSms ? 'on' : 'off'}${wantSms && !smsConfigured() ? ' — NOT_CONFIGURED' : ''}, email ${wantEmail ? 'on' : 'off'}${wantEmail && !smtpConfigured() ? ' — NOT_CONFIGURED' : ''})`,
      meta: { number: row.number, event: kind, smsQueued, emailQueued },
    });
  } catch (err: any) {
    // Absolute safety net: a customer-notification failure must never break the caller.
    console.error(`[order-sms] ${kind} enqueue failed:`, err?.message ?? err);
  }
}
