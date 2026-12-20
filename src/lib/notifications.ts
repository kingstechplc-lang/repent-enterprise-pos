// Repent Enterprise — notification dispatcher: per-event delivery methods
// (in-app + SMTP email), admin-configurable (Administration → Notifications →
// Delivery Methods). Developed and Powered by KINGSTECH PLC.
//
// DESIGN
// - Event registry: NOTIFICATION_EVENTS lists every dispatchable business
//   event. Admins toggle In-app / Email PER event (Setting key 'notifications').
// - notify() is the single dispatch path: it honours the admin's method
//   choices, never throws (failures are recorded, not propagated), and
//   deduplicates repeated events (same event + dedupKey within 12 h).
// - HONESTY: email rows record the real SMTP outcome (SENT / FAILED /
//   NOT_CONFIGURED / NO_RECIPIENTS); nothing is ever marked sent without the
//   SMTP server accepting it. When In-app is off and Email is on, no visible
//   notification is created — the email attempt is recorded in the audit log.
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { sendEmail, emailEnvelope, smtpConfigured, smtpFromAddress } from '@/lib/email';

export const NOTIFICATION_EVENTS = ['LOW_STOCK', 'OUT_OF_STOCK', 'ANNOUNCEMENT', 'TEST', 'NEW_ORDER', 'ORDER_PAID', 'REVIEW_SUBMITTED', 'RETURN_REQUESTED'] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export type EventMethods = { inApp: boolean; email: boolean };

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
  LOW_STOCK: { inApp: true, email: false },
  OUT_OF_STOCK: { inApp: true, email: false },
  ANNOUNCEMENT: { inApp: true, email: false },
  TEST: { inApp: true, email: true },
  NEW_ORDER: { inApp: true, email: false },
  ORDER_PAID: { inApp: true, email: false },
  REVIEW_SUBMITTED: { inApp: true, email: false },
  RETURN_REQUESTED: { inApp: true, email: false },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEDUP_WINDOW_MS = 12 * 60 * 60 * 1000; // 12 hours

export type NotifyConfig = {
  events: Record<NotificationEvent, EventMethods>;
  emailRecipients: string[];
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
          }
        : { ...def };
  }
  const recipients = Array.isArray(raw.emailRecipients)
    ? (raw.emailRecipients as unknown[]).filter((r): r is string => typeof r === 'string' && EMAIL_RE.test(r.trim())).map((r) => r.trim()).slice(0, 20)
    : [];
  return { events, emailRecipients: recipients };
}

export type NotifyResult = {
  event: NotificationEvent;
  deduped: boolean;
  inApp: { created: boolean; notificationId?: string };
  email: { attempted: boolean; status: 'SKIPPED' | 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'NO_RECIPIENTS'; error?: string; recipients: string[] };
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

    // ---- email (SMTP) ----
    if (methods.email) {
      out.email.attempted = true;
      if (cfg.emailRecipients.length === 0) {
        out.email.status = 'NO_RECIPIENTS';
        if (notificationId) {
          await db.notification.update({ where: { id: notificationId }, data: { emailStatus: 'NO_RECIPIENTS' } });
        }
      } else {
        const org = await db.organization.findUnique({ where: { id: opts.orgId }, select: { name: true } });
        const result = await sendEmail({
          to: cfg.emailRecipients,
          subject: `${opts.title} — ${org?.name ?? 'Repent Enterprise'}`,
          text: `${opts.title}\n\n${opts.body}\n\n— Sent automatically by ${org?.name ?? 'Repent Enterprise'} POS (Developed and Powered by KINGSTECH PLC)`,
          html: emailEnvelope(
            org?.name ?? 'Repent Enterprise',
            opts.title,
            opts.body
              .split('\n')
              .map((l) => `<p style="margin:0 0 10px;">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
              .join(''),
          ),
        });
        out.email.status = result.status === 'SENT' ? 'SENT' : result.status;
        out.email.error = result.error;
        out.email.recipients = cfg.emailRecipients;
        if (notificationId) {
          await db.notification.update({
            where: { id: notificationId },
            data: {
              emailStatus: result.status === 'SENT' ? 'SENT' : result.status,
              ...(result.error ? { emailError: result.error } : {}),
            },
          });
        }
      }
      // Email-only (in-app off) or any attempt: audit the real outcome.
      await audit({
        orgId: opts.orgId,
        action: 'notification.email',
        entityType: 'Notification',
        entityId: notificationId,
        outcome: out.email.status === 'SENT' ? 'SUCCESS' : 'FAILURE',
        reason: out.email.status === 'SENT' ? undefined : `email ${out.email.status}${out.email.error ? `: ${out.email.error}` : ''}`,
        meta: { event: opts.event, title: opts.title, emailStatus: out.email.status, recipientCount: cfg.emailRecipients.length },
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
