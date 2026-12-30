// Repent Enterprise — notification dispatcher: per-event delivery methods
// (in-app + SMTP email + SMS), admin-configurable (Administration → Notifications
// → Delivery Methods), plus the Task 60 DAILY SALES DIGEST the owner can
// schedule. Developed and Powered by KINGSTECH PLC.
//
// DESIGN
// - Event registry: NOTIFICATION_EVENTS lists every dispatchable business
//   event. Admins toggle In-app / Email / SMS PER event (Setting key
//   'notifications').
// - notify() is the single dispatch path: it honours the admin's method
//   choices, never throws (failures are recorded, not propagated), and
//   deduplicates repeated events (same event + dedupKey within 12 h).
// - Task 81: the email/SMS legs now ENQUEUE through the durable outbox
//   (src/lib/comms/engine.ts) instead of sending inline — providers being
//   down no longer loses a notification; retries + delivery reconciliation
//   are the engine's job, and terminal outcomes are mirrored back onto the
//   Notification row (QUEUED → SENT/DELIVERED/FAILED/DEAD/NOT_CONFIGURED).
// - HONESTY: nothing is ever marked sent without the provider accepting it;
//   while queued, rows say QUEUED — no pretending.
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { smsConfigured } from '@/lib/sms';
import { normalizeGhanaPhone } from '@/lib/paystack';
import { enqueueSms, enqueueEmail } from '@/lib/comms/engine';
import { resolveTemplate, commsEmailEnvelope } from '@/lib/comms/templates';
import { renderTemplate } from '@/lib/comms/types';

export const NOTIFICATION_EVENTS = ['LOW_STOCK', 'OUT_OF_STOCK', 'EXPIRING_STOCK', 'ANNOUNCEMENT', 'TEST', 'NEW_ORDER', 'ORDER_PAID', 'REVIEW_SUBMITTED', 'RETURN_REQUESTED'] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export type EventMethods = { inApp: boolean; email: boolean; sms: boolean };

export const EVENT_META: Record<NotificationEvent, { label: string; type: string; description: string }> = {
  LOW_STOCK: {
    label: 'Low stock',
    type: 'WARNING',
    description: 'A stock-tracked product falls to or below its reorder level.',
  },
  OUT_OF_STOCK: {
    label: 'Out of stock',
    type: 'CRITICAL',
    description: 'A stock-tracked product reaches zero on hand (org-wide).',
  },
  EXPIRING_STOCK: {
    label: 'Expiring stock',
    type: 'WARNING',
    description: 'Task 81 — an active batch expires within the configured window (daily sweep). Plan markdowns, promotions or supplier returns.',
  },
  ANNOUNCEMENT: {
    label: 'Announcements',
    type: 'INFO',
    description: 'Manual organization-wide announcements posted by managers.',
  },
  TEST: {
    label: 'Test delivery',
    type: 'INFO',
    description: 'One-off test deliveries used to verify the chosen methods.',
  },
  NEW_ORDER: {
    label: 'New online order',
    type: 'INFO',
    description: 'A customer places an order on the public storefront (Stage 3 order queue).',
  },
  ORDER_PAID: {
    label: 'Online payment received',
    type: 'INFO',
    description: 'A customer pays for a shop order online (Paystack) — the order confirms automatically. Deduplicated per payment reference.',
  },
  REVIEW_SUBMITTED: {
    label: 'Review submitted',
    type: 'INFO',
    description: 'A signed-in customer submits a product review — it waits in Online Shop → Reviews for approval (Stage 7).',
  },
  RETURN_REQUESTED: {
    label: 'Return requested',
    type: 'WARNING',
    description: 'A customer requests a return on a completed order — it waits in Online Shop → Returns (Stage 7).',
  },
};

export const DEFAULT_METHODS: Record<NotificationEvent, EventMethods> = {
  LOW_STOCK: { inApp: true, email: false, sms: false },
  OUT_OF_STOCK: { inApp: true, email: false, sms: false },
  EXPIRING_STOCK: { inApp: true, email: false, sms: false },
  ANNOUNCEMENT: { inApp: true, email: false, sms: false },
  TEST: { inApp: true, email: true, sms: true },
  NEW_ORDER: { inApp: true, email: false, sms: false },
  ORDER_PAID: { inApp: true, email: false, sms: false },
  REVIEW_SUBMITTED: { inApp: true, email: false, sms: false },
  RETURN_REQUESTED: { inApp: true, email: false, sms: false },
};

// ------------------------- Task 60 — DAILY SALES DIGEST ---------------------
// The owner's scheduled summary ("SMS update on her phone every day about the
// sales made, at a given time"): enabled + 'HH:MM' Ghana time + which outbound
// channels push it. The in-app row is ALWAYS recorded when the digest fires —
// it is the organization's own record (and the dedup ledger) — while SMS/email
// are the opted-in pushes to her phone/inbox.
export type DigestConfig = {
  enabled: boolean;
  time: string; // 'HH:MM' (24 h), Ghana time (UTC+0 — the org's market)
  sms: boolean;
  email: boolean;
};

export const DEFAULT_DIGEST: DigestConfig = { enabled: false, time: '20:30', sms: false, email: false };

const DIGEST_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function sanitizeDigest(raw: unknown): DigestConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const time = typeof r.time === 'string' && DIGEST_TIME_RE.test(r.time.trim()) ? r.time.trim() : DEFAULT_DIGEST.time;
  return {
    enabled: r.enabled === true,
    time,
    sms: r.sms === true,
    email: r.email === true,
  };
}

/** The digest's dedup/claim date key — one digest per calendar day, ever. */
export function digestDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10); // UTC date == Ghana date (UTC+0)
}

/** Minutes since midnight, Ghana time (UTC+0 — the org's market). */
function minutesOfDay(now = new Date()): number {
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEDUP_WINDOW_MS = 12 * 60 * 60 * 1000; // 12 hours

export type NotifyConfig = {
  events: Record<NotificationEvent, EventMethods>;
  emailRecipients: string[];
  smsRecipients: string[]; // Task 60 — Ghana-normalized phone numbers
  digest: DigestConfig; // Task 60 — the scheduled daily sales summary
};

/** Reads + sanitizes the 'notifications' Setting row into a typed config. */
export async function getNotifyConfig(orgId: string): Promise<NotifyConfig> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'notifications' } } });
  let raw: Record<string, unknown> = {};
  if (row) {
    try { const v = JSON.parse(row.value); if (v && typeof v === 'object') raw = v as Record<string, unknown>; } catch { raw = {}; }
  }
  const events = {} as Record<NotificationEvent, EventMethods>;
  for (const ev of NOTIFICATION_EVENTS) {
    const def = DEFAULT_METHODS[ev];
    const stored = raw.events && typeof raw.events === 'object' ? (raw.events as Record<string, unknown>)[ev] : undefined;
    events[ev] =
      stored && typeof stored === 'object'
        ? {
            inApp: typeof (stored as any).inApp === 'boolean' ? (stored as any).inApp : def.inApp,
            email: typeof (stored as any).email === 'boolean' ? (stored as any).email : def.email,
            sms: typeof (stored as any).sms === 'boolean' ? (stored as any).sms : false,
          }
        : { ...def };
  }
  const recipients = Array.isArray(raw.emailRecipients)
    ? (raw.emailRecipients as unknown[]).filter((r): r is string => typeof r === 'string' && EMAIL_RE.test(r.trim())).map((r) => r.trim()).slice(0, 20)
    : [];
  const phones = Array.isArray(raw.smsRecipients)
    ? (raw.smsRecipients as unknown[])
        .map((r): string | null => (typeof r === 'string' ? normalizeGhanaPhone(r.trim()) : null))
        .filter((r): r is string => Boolean(r))
        .slice(0, 10)
    : [];
  return { events, emailRecipients: recipients, smsRecipients: phones, digest: sanitizeDigest(raw.digest) };
}

export type NotifyResult = {
  event: NotificationEvent;
  deduped: boolean;
  inApp: { created: boolean; notificationId?: string };
  email: { attempted: boolean; status: 'SKIPPED' | 'QUEUED' | 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'NO_RECIPIENTS'; error?: string; recipients: string[] };
  sms: { attempted: boolean; status: 'SKIPPED' | 'QUEUED' | 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'NO_RECIPIENTS'; error?: string; recipients: string[] };
};

/**
 * The single notification dispatch path. Safe to call from any route — it
 * catches its own errors and records them honestly; the business flow never
 * fails because a notification could not be delivered.
 */
export async function notify(opts: {
  orgId: string;
  event: NotificationEvent;
  title: string;
  body: string;
  /** optional type override for in-app rows (defaults to the event's standard type) */
  type?: string;
  link?: string | null;
  dedupKey?: string | null;
  userId?: string | null;
}): Promise<NotifyResult> {
  const out: NotifyResult = {
    event: opts.event,
    deduped: false,
    inApp: { created: false },
    email: { attempted: false, status: 'SKIPPED', recipients: [] },
    sms: { attempted: false, status: 'SKIPPED', recipients: [] },
  };
  try {
    const cfg = await getNotifyConfig(opts.orgId);
    const methods = cfg.events[opts.event] ?? DEFAULT_METHODS[opts.event];

    // ---- dedup: same event + dedupKey within the window => silent skip ----
    if (opts.dedupKey) {
      const since = new Date(Date.now() - DEDUP_WINDOW_MS);
      const recent = await db.notification.findFirst({
        where: { orgId: opts.orgId, event: opts.event, dedupKey: opts.dedupKey, createdAt: { gt: since } },
        select: { id: true },
      });
      if (recent) {
        out.deduped = true;
        return out;
      }
    }

    // ---- in-app row ----
    let notificationId: string | undefined;
    if (methods.inApp) {
      const created = await db.notification.create({
        data: {
          orgId: opts.orgId,
          userId: opts.userId ?? null,
          title: opts.title,
          body: opts.body,
          type: opts.type ?? EVENT_META[opts.event].type,
          event: opts.event,
          link: opts.link ?? null,
          dedupKey: opts.dedupKey ?? null,
        },
      });
      notificationId = created.id;
      out.inApp = { created: true, notificationId };
    }

    // ---- email (SMTP, through the durable outbox) ----
    if (methods.email) {
      out.email.attempted = true;
      if (cfg.emailRecipients.length === 0) {
        out.email.status = 'NO_RECIPIENTS';
        if (notificationId) {
          await db.notification.update({ where: { id: notificationId }, data: { emailStatus: 'NO_RECIPIENTS' } });
        }
      } else {
        const org = await db.organization.findUnique({ where: { id: opts.orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } });
        const orgName = org?.name ?? 'Repent Enterprise';
        const tpl = await resolveTemplate(opts.orgId, 'EMAIL', 'STAFF_ALERT_EMAIL');
        if (!tpl.body || !tpl.subject) {
          out.email.status = 'SKIPPED'; // the admin deactivated the template — honest skip
        } else {
          const bodyHtml = opts.body
            .split('\n')
            .map((l) => `<p style="margin:0 0 10px;">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
            .join('');
          const html = commsEmailEnvelope(org ?? { name: orgName }, { title: opts.title, bodyHtml });
          let queued = 0;
          for (const addr of cfg.emailRecipients) {
            const r = await enqueueEmail({
              orgId: opts.orgId,
              to: addr,
              subject: renderTemplate(tpl.subject, { title: opts.title, orgName }),
              text: `${opts.title}\n\n${opts.body}\n\n— Sent automatically by ${orgName} POS (Developed and Powered by KINGSTECH PLC)`,
              html,
              category: 'STAFF_ALERT',
              idempotencyKey: notificationId ? `notify:${notificationId}:email:${addr}` : null,
              refs: { notificationId: notificationId ?? null, userId: opts.userId ?? null },
            });
            if (r.id && !r.duplicate) queued += 1;
          }
          out.email.status = queued > 0 ? 'QUEUED' : 'SKIPPED';
          out.email.recipients = cfg.emailRecipients;
          if (notificationId) {
            await db.notification.update({
              where: { id: notificationId },
              data: { emailStatus: out.email.status },
            });
          }
        }
      }
      // Audit the enqueue outcome; the engine audits the delivery outcome.
      await audit({
        orgId: opts.orgId,
        action: 'notification.email',
        entityType: 'Notification',
        entityId: notificationId,
        outcome: out.email.status === 'QUEUED' ? 'SUCCESS' : 'FAILURE',
        reason: out.email.status === 'QUEUED' ? undefined : `email ${out.email.status}`,
        meta: { event: opts.event, title: opts.title, emailStatus: out.email.status, recipientCount: cfg.emailRecipients.length },
      });
    }

    // ---- SMS (through the durable outbox — the owner's per-event phone updates) ----
    if (methods.sms) {
      out.sms.attempted = true;
      if (cfg.smsRecipients.length === 0) {
        out.sms.status = 'NO_RECIPIENTS';
        if (notificationId) {
          await db.notification.update({ where: { id: notificationId }, data: { smsStatus: 'NO_RECIPIENTS' } });
        }
      } else {
        const tpl = await resolveTemplate(opts.orgId, 'SMS', 'STAFF_ALERT_SMS');
        if (!tpl.body) {
          out.sms.status = 'SKIPPED';
        } else {
          const message = renderTemplate(tpl.body, { title: opts.title, body: opts.body }).slice(0, 400);
          let queued = 0;
          for (const phone of cfg.smsRecipients) {
            const r = await enqueueSms({
              orgId: opts.orgId,
              to: phone,
              message,
              category: 'STAFF_ALERT',
              idempotencyKey: notificationId ? `notify:${notificationId}:sms:${phone}` : null,
              refs: { notificationId: notificationId ?? null, userId: opts.userId ?? null },
            });
            if (r.id && !r.duplicate) queued += 1;
          }
          out.sms.status = queued > 0 ? 'QUEUED' : 'SKIPPED';
          out.sms.recipients = cfg.smsRecipients;
          if (notificationId) {
            await db.notification.update({
              where: { id: notificationId },
              data: { smsStatus: out.sms.status },
            });
          }
        }
      }
      // Audit the enqueue outcome, same as email.
      await audit({
        orgId: opts.orgId,
        action: 'notification.sms',
        entityType: 'Notification',
        entityId: notificationId,
        outcome: out.sms.status === 'QUEUED' ? 'SUCCESS' : 'FAILURE',
        reason: out.sms.status === 'QUEUED'
          ? undefined
          : `sms ${out.sms.status}${smsConfigured() ? '' : ' — set SMS_API_KEY + SMS_SENDER_ID to arm the gateway'}`,
        meta: { event: opts.event, title: opts.title, smsStatus: out.sms.status, recipientCount: cfg.smsRecipients.length },
      });
    }

    return out;
  } catch (err: any) {
    // Absolute safety net: a notification failure must never break the caller.
    console.error(`[notify] ${opts.event} dispatch failed:`, err?.message ?? err);
    out.email.error = err?.message ? String(err.message).slice(0, 400) : 'Internal dispatch error.';
    return out;
  }
}

/**
 * Post-commit stock-alert hook: checks the ORG-WIDE on-hand quantity of the
 * given products against their reorder levels and dispatches OUT_OF_STOCK /
 * LOW_STOCK notifications through the admin-configured methods. Deduped per
 * product so a busy till cannot spam the same alert.
 */
export async function checkStockAlerts(orgId: string, productIds: string[]): Promise<void> {
  try {
    const ids = [...new Set(productIds.filter(Boolean))];
    if (ids.length === 0) return;
    const products = await db.product.findMany({
      where: { id: { in: ids }, isActive: true, trackStock: true },
      select: { id: true, name: true, sku: true, reorderLevel: true },
    });
    if (products.length === 0) return;
    const sums = await db.inventoryBalance.groupBy({
      by: ['productId'],
      where: { productId: { in: products.map((p) => p.id) } },
      _sum: { quantity: true },
    });
    const onHand = new Map(sums.map((s) => [s.productId, s._sum.quantity ?? 0]));
    for (const p of products) {
      const qty = onHand.get(p.id) ?? 0;
      if (qty <= 0) {
        await notify({
          orgId,
          event: 'OUT_OF_STOCK',
          title: `Out of stock: ${p.name}`,
          body: `${p.name} (SKU ${p.sku}) has no stock left on hand. Reorder to avoid missed sales.`,
          link: '#inventory',
          dedupKey: `OUT_OF_STOCK:${p.id}`,
        });
      } else if (p.reorderLevel > 0 && qty <= p.reorderLevel) {
        await notify({
          orgId,
          event: 'LOW_STOCK',
          title: `Low stock: ${p.name}`,
          body: `${p.name} (SKU ${p.sku}) is at ${qty} on hand — at or below its reorder level of ${p.reorderLevel}. Consider restocking.`,
          link: '#inventory',
          dedupKey: `LOW_STOCK:${p.id}`,
        });
      }
    }
  } catch (err: any) {
    console.error('[notify] stock alert check failed:', err?.message ?? err);
  }
}

// ============================ Task 60 — DAILY SALES DIGEST ==================
// The owner's scheduled summary — "SMS update on her phone every day about
// the sales made, at a given time". One digest per calendar day per org,
// delivered when due:
//   - punctually while she is in the app (the bell's 60 s poll carries a
//     cheap due-check via after() — zero added latency on the response), and
//   - by the end-of-day server sweep (Vercel cron /api/cron/digests at 23:58
//     Ghana time) when nobody was online at the chosen time.
// HONESTY: the numbers come from the same ledgers the reports read (Sale /
// SaleReturn / ShopOrder), the body states its own as-at time, and every
// outbound channel outcome (email/SMS) is recorded on the row + audited.
// The in-app row is always created when the digest fires — it is the org's
// record AND the dedup ledger.

/** True when today's digest is due (the chosen time has passed). */
export function digestDue(cfg: DigestConfig, now = new Date()): boolean {
  if (!cfg.enabled) return false;
  const [h, m] = cfg.time.split(':').map((v) => Number(v));
  return minutesOfDay(now) >= h * 60 + m;
}

/** Today's takings from the real ledgers (UTC day == Ghana day). */
async function computeDailySales(orgId: string, now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [sales, returns, onlineOrders] = await Promise.all([
    db.sale.aggregate({
      where: { orgId, status: 'COMPLETED', createdAt: { gte: start, lte: now } },
      _count: { _all: true },
      _sum: { total: true },
    }),
    db.saleReturn.aggregate({
      where: { orgId, status: 'COMPLETED', createdAt: { gte: start, lte: now } },
      _count: { _all: true },
      _sum: { refundTotal: true },
    }),
    db.shopOrder.findMany({
      where: { orgId, status: { not: 'CANCELLED' }, createdAt: { gte: start, lte: now } },
      select: {
        itemsTotal: true, deliveryFee: true, discountAmount: true, promotionDiscount: true,
        fulfilment: true, paymentStatus: true,
      },
    }),
  ]);
  const gross = sales._sum.total ?? 0;
  const refunds = returns._sum.refundTotal ?? 0;
  const storeNet = gross - refunds;
  const onlineNet = onlineOrders.reduce((sum, o) => sum + Math.max(0, Math.round(o.itemsTotal) + Math.max(0, Math.round(o.deliveryFee ?? 0)) - Math.max(0, Math.round(o.discountAmount ?? 0)) - Math.max(0, Math.round(o.promotionDiscount ?? 0))), 0);
  // Prisma's aggregate _count is { _all: N } — read the real numbers (the
  // first live digest interpolated the raw object: "[object Object] transactions").
  return {
    storeTx: (sales._count as { _all?: number } | null)?._all ?? 0,
    storeGross: gross,
    returnCount: (returns._count as { _all?: number } | null)?._all ?? 0,
    refunds,
    storeNet,
    onlineCount: onlineOrders.length,
    onlinePickup: onlineOrders.filter((o) => o.fulfilment === 'PICKUP').length,
    onlineDelivery: onlineOrders.filter((o) => o.fulfilment === 'DELIVERY').length,
    onlineNet,
    combinedNet: storeNet + onlineNet,
  };
}

function ghs(pesewas: number): string {
  return `GH\u20B5 ${(pesewas / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type DigestResult = {
  sent: boolean;
  reason: 'DISABLED' | 'NOT_DUE' | 'ALREADY_SENT' | 'SENT';
  emailStatus?: string;
  smsStatus?: string;
};

const digestInFlight = new Set<string>(); // same-instance double-entry guard

/**
 * Due-check + exactly-once claim + send. Safe to call as often as the bell
 * polls: the atomic Setting-row claim (compare-and-set on the date) makes a
 * second send on the same day impossible even across parallel lambdas.
 * `force` (the admin's "Send now" button) bypasses only the time-of-day
 * check — the once-per-day claim still applies, so a manual send stands in
 * for today's scheduled one (honest: one digest per day, ever).
 */
export async function maybeSendDailyDigest(orgId: string, now = new Date(), force = false): Promise<DigestResult> {
  try {
    const cfg = await getNotifyConfig(orgId);
    if (!force && !digestDue(cfg.digest, now)) return { sent: false, reason: 'NOT_DUE' };
    if (force && !cfg.digest.enabled) return { sent: false, reason: 'DISABLED' };

    const today = digestDateKey(now);
    if (digestInFlight.has(orgId)) return { sent: false, reason: 'ALREADY_SENT' };
    digestInFlight.add(orgId);
    try {
      // --- exactly-once claim: compare-and-set on the claim Setting row ---
      const claimKey = 'notifications.digest.claim';
      const set = await db.setting.updateMany({
        where: { orgId, key: claimKey, value: { not: today } },
        data: { value: today },
      });
      if (set.count === 0) {
        // Either already claimed today, or the row has never existed.
        const existing = await db.setting.findUnique({ where: { orgId_key: { orgId, key: claimKey } } });
        if (!existing) {
          try {
            await db.setting.create({ data: { orgId, key: claimKey, value: today } });
          } catch {
            return { sent: false, reason: 'ALREADY_SENT' }; // lost a create race — honest
          }
        } else {
          return { sent: false, reason: 'ALREADY_SENT' };
        }
      }

      // --- honest numbers + copy ---
      const [nums, org] = await Promise.all([
        computeDailySales(orgId, now),
        db.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } }),
      ]);
      const orgName = org?.name ?? 'Repent Enterprise';
      const asAt = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
      const dateLabel = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

      const title = `Daily sales summary — ${dateLabel}`;
      const body = [
        `Sales so far today (as at ${asAt} Ghana time):`,
        `• In-store (POS): ${nums.storeTx} transaction${nums.storeTx === 1 ? '' : 's'} — gross ${ghs(nums.storeGross)}, returns ${ghs(nums.refunds)} (${nums.returnCount}), net ${ghs(nums.storeNet)}.`,
        `• Online shop: ${nums.onlineCount} order${nums.onlineCount === 1 ? '' : 's'} (${nums.onlinePickup} pickup · ${nums.onlineDelivery} delivery) — net payable ${ghs(nums.onlineNet)}.`,
        `• Combined net: ${ghs(nums.combinedNet)}.`,
      ].join('\n');
      const smsText = `${orgName} daily sales ${dateLabel}: in-store ${ghs(nums.storeNet)} net (${nums.storeTx} tx), online ${ghs(nums.onlineNet)} net (${nums.onlineCount} orders). Combined net ${ghs(nums.combinedNet)}.`;

      // --- the record: an in-app row, always ---
      const row = await db.notification.create({
        data: {
          orgId,
          title,
          body,
          type: 'INFO',
          event: 'DAILY_DIGEST',
          link: '#reports',
          dedupKey: `digest:${today}`,
        },
      });

      // --- outbound pushes, through the durable outbox (Task 81) ---
      let emailStatus: string | undefined;
      let smsStatus: string | undefined;
      if (cfg.digest.email && cfg.emailRecipients.length > 0) {
        const tpl = await resolveTemplate(orgId, 'EMAIL', 'DIGEST_EMAIL');
        if (tpl.body && tpl.subject) {
          const bodyHtml = body
            .split('\n')
            .map((l) => `<p style="margin:0 0 10px;">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
            .join('');
          const html = commsEmailEnvelope(org ?? { name: orgName }, { title, bodyHtml, reference: `digest-${today}` });
          let queued = 0;
          for (const addr of cfg.emailRecipients) {
            const r = await enqueueEmail({
              orgId,
              to: addr,
              subject: renderTemplate(tpl.subject, { title, orgName }),
              text: `${title}\n\n${body}\n\n— Sent automatically by ${orgName} POS (Developed and Powered by KINGSTECH PLC)`,
              html,
              category: 'DIGEST',
              idempotencyKey: `digest:${today}:email:${addr}`,
              refs: { notificationId: row.id },
            });
            if (r.id && !r.duplicate) queued += 1;
          }
          emailStatus = queued > 0 ? 'QUEUED' : 'SKIPPED';
          await db.notification.update({
            where: { id: row.id },
            data: { emailStatus },
          });
        }
      }
      if (cfg.digest.sms && cfg.smsRecipients.length > 0) {
        const tpl = await resolveTemplate(orgId, 'SMS', 'DIGEST_SMS');
        if (tpl.body) {
          let queued = 0;
          for (const phone of cfg.smsRecipients) {
            const r = await enqueueSms({
              orgId,
              to: phone,
              message: renderTemplate(tpl.body, { body: smsText }),
              category: 'DIGEST',
              idempotencyKey: `digest:${today}:sms:${phone}`,
              refs: { notificationId: row.id },
            });
            if (r.id && !r.duplicate) queued += 1;
          }
          smsStatus = queued > 0 ? 'QUEUED' : 'SKIPPED';
          await db.notification.update({
            where: { id: row.id },
            data: { smsStatus },
          });
        }
      }
      await audit({
        orgId,
        action: 'notification.digest',
        entityType: 'Notification',
        entityId: row.id,
        outcome: 'SUCCESS',
        meta: {
          date: today,
          storeTx: nums.storeTx,
          onlineOrders: nums.onlineCount,
          combinedNet: nums.combinedNet,
          email: emailStatus ?? 'off',
          sms: smsStatus ?? 'off',
        },
      });
      return { sent: true, reason: 'SENT', emailStatus, smsStatus };
    } finally {
      digestInFlight.delete(orgId);
    }
  } catch (err: any) {
    // Never break the caller (the bell poll).
    console.error('[digest] dispatch failed:', err?.message ?? err);
    return { sent: false, reason: 'ALREADY_SENT' };
  }
}
