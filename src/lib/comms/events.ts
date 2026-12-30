// Repent Enterprise — automated communication events (Task 81): the eight
// event categories wired through the unified engine. Developed and Powered by
// KINGSTECH PLC.
//
//   1. SALE_RECEIPT   — queued right after a POS sale commits (after()).
//   2. PAYMENT_CONFIRMED — queued after a credit repayment records.
//   3. CREDIT_REMINDER — daily sweep: upcoming-due + overdue, gap-throttled.
//   4. ORDER_LIFECYCLE — the Task 48 flow, now through the engine (see
//      src/lib/ecommerce/order-sms.ts), plus the new email option.
//   5. Inventory alerts — the existing LOW_STOCK / OUT_OF_STOCK path plus the
//      new EXPIRING_STOCK sweep, all via notify() → queue.
//   6. BIRTHDAY — daily sweep, marketing-consent gated, once per customer
//      per birthday (idempotency-keyed per year).
//   7. CAMPAIGN — src/lib/comms/campaigns.ts.
//   8. OTP — src/lib/comms/arkesel.ts (documented generate/verify pair).
//
// Every event resolves its copy through the org's template (or the built-in
// default), renders the FINAL content at enqueue time, and writes durable
// outbox rows with full business refs. All customer-facing automations are
// OFF by default — the owner opts in per event (Communication → Automation).
import { db } from '@/lib/db';
import { notify } from '@/lib/notifications';
import { customerOutstanding, OPEN_INVOICE_STATUSES } from '@/lib/credit';
import { enqueueSms, enqueueEmail, type EnqueueOutcome } from '@/lib/comms/engine';
import { resolveTemplate, commsEmailEnvelope } from '@/lib/comms/templates';
import { commsMoney, renderTemplate, commsDateKey } from '@/lib/comms/types';

// ---------------------------------------------------------------------------
// Automation config — Setting key 'comms.automation' (its own row, like
// 'customer_sms': configs never clobber each other)
// ---------------------------------------------------------------------------
export type CommsAutomationConfig = {
  salesReceipt: { sms: boolean; email: boolean };
  paymentConfirmation: { sms: boolean; email: boolean };
  creditReminders: { sms: boolean; email: boolean; upcomingDays: number; gapDays: number };
  birthdays: { sms: boolean; email: boolean };
  orderEmail: { enabled: boolean; events: Record<string, boolean> };
  expiring: { enabled: boolean; days: number };
  /** Clearly-labelled ESTIMATE only — the owner's real Arkesel rate, for cost views. */
  costPerSmsMinor: number;
};

export const DEFAULT_AUTOMATION: CommsAutomationConfig = {
  salesReceipt: { sms: false, email: false },
  paymentConfirmation: { sms: false, email: false },
  creditReminders: { sms: false, email: false, upcomingDays: 3, gapDays: 7 },
  birthdays: { sms: false, email: false },
  orderEmail: { enabled: false, events: { PLACED: true, CONFIRMED: true, READY: true, COMPLETED: true, CANCELLED: true } },
  expiring: { enabled: false, days: 14 },
  costPerSmsMinor: 5, // GHS 0.05 per segment — a placeholder ESTIMATE; the owner sets the real rate
};

const clampInt = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : dflt;
};

export function sanitizeAutomation(raw: unknown): CommsAutomationConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  // Channel pair: booleans default OFF — the owner opts in per event.
  const chPair = (v: unknown): { sms: boolean; email: boolean } => ({
    sms: !!(v && typeof v === 'object' && (v as any).sms === true),
    email: !!(v && typeof v === 'object' && (v as any).email === true),
  });
  const orderEvents = { ...DEFAULT_AUTOMATION.orderEmail.events };
  if (r.orderEmail?.events && typeof r.orderEmail.events === 'object') {
    for (const k of Object.keys(orderEvents)) {
      if (typeof (r.orderEmail.events as Record<string, unknown>)[k] === 'boolean') {
        orderEvents[k] = (r.orderEmail.events as Record<string, boolean>)[k];
      }
    }
  }
  return {
    salesReceipt: chPair(r.salesReceipt),
    paymentConfirmation: chPair(r.paymentConfirmation),
    creditReminders: {
      ...chPair(r.creditReminders),
      upcomingDays: clampInt((r.creditReminders as any)?.upcomingDays, 1, 30, DEFAULT_AUTOMATION.creditReminders.upcomingDays),
      gapDays: clampInt((r.creditReminders as any)?.gapDays, 1, 90, DEFAULT_AUTOMATION.creditReminders.gapDays),
    },
    birthdays: chPair(r.birthdays),
    orderEmail: {
      enabled: r.orderEmail?.enabled === true,
      events: orderEvents,
    },
    expiring: {
      enabled: r.expiring?.enabled === true,
      days: clampInt(r.expiring?.days, 1, 90, DEFAULT_AUTOMATION.expiring.days),
    },
    costPerSmsMinor: clampInt(r.costPerSmsMinor, 0, 100_000, DEFAULT_AUTOMATION.costPerSmsMinor),
  };
}

const AUTOMATION_KEY = 'comms.automation';

export async function getAutomationConfig(orgId: string): Promise<CommsAutomationConfig> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: AUTOMATION_KEY } } });
  if (!row) return { ...DEFAULT_AUTOMATION };
  try {
    return sanitizeAutomation(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_AUTOMATION };
  }
}

export async function saveAutomationConfig(orgId: string, cfg: CommsAutomationConfig): Promise<void> {
  await db.setting.upsert({
    where: { orgId_key: { orgId, key: AUTOMATION_KEY } },
    update: { value: JSON.stringify(cfg) },
    create: { orgId, key: AUTOMATION_KEY, value: JSON.stringify(cfg) },
  });
}

// ---------------------------------------------------------------------------
// 1. Sales receipts — after a POS sale commits
// ---------------------------------------------------------------------------
const METHOD_LABELS: Record<string, string> = { CASH: 'cash', MOMO: 'mobile money', BANK: 'bank transfer', CARD: 'card', CREDIT: 'credit', LOYALTY: 'loyalty points' };
export function methodLabel(m: string): string {
  return METHOD_LABELS[m] ?? m.toLowerCase();
}

export async function queueSaleReceipt(orgId: string, saleId: string): Promise<{ sms: EnqueueOutcome | null; email: EnqueueOutcome | null }> {
  try {
    const cfg = await getAutomationConfig(orgId);
    if (!cfg.salesReceipt.sms && !cfg.salesReceipt.email) return { sms: null, email: null };
    const sale = await db.sale.findUnique({
      where: { id: saleId },
      select: {
        id: true, code: true, branchId: true, total: true, paidTotal: true, changeDue: true, createdAt: true,
        lines: { select: { productName: true, qty: true, unitPrice: true, lineTotal: true } },
        payments: { select: { method: true, amount: true } },
        invoice: { select: { number: true, total: true, dueDate: true } },
        customer: { select: { id: true, name: true, phone: true, email: true } },
        org: { select: { name: true, phone: true, email: true, address: true, currencySymbol: true } },
      },
    });
    if (!sale?.customer) return { sms: null, email: null }; // walk-ins get the printed receipt
    const symbol = sale.org.currencySymbol || 'GH₵';
    const creditNote = sale.invoice
      ? ` ${commsMoney(sale.invoice.total, symbol)} is due${sale.invoice.dueDate ? ` by ${sale.invoice.dueDate.toISOString().slice(0, 10)}` : ''} (invoice ${sale.invoice.number}).`
      : '';

    let sms: EnqueueOutcome | null = null;
    if (cfg.salesReceipt.sms && sale.customer.phone) {
      const tpl = await resolveTemplate(orgId, 'SMS', 'SALE_RECEIPT_SMS');
      if (tpl.body) {
        sms = await enqueueSms({
          orgId,
          to: sale.customer.phone,
          message: renderTemplate(tpl.body, {
            orgName: sale.org.name, customerName: sale.customer.name.split(' ')[0] || sale.customer.name,
            saleCode: sale.code, itemCount: sale.lines.reduce((s, l) => s + l.qty, 0),
            total: commsMoney(sale.total, symbol), creditNote,
          }),
          category: 'SALE_RECEIPT',
          recipientName: sale.customer.name,
          priority: 5, // receipts outrank bulk/campaign traffic
          idempotencyKey: `sale-receipt:sms:${saleId}`,
          refs: { saleId, customerId: sale.customer.id, branchId: sale.branchId },
        });
      }
    }

    let email: EnqueueOutcome | null = null;
    if (cfg.salesReceipt.email && sale.customer.email) {
      const tpl = await resolveTemplate(orgId, 'EMAIL', 'SALE_RECEIPT_EMAIL');
      if (tpl.body && tpl.subject) {
        const rows = sale.lines.map((l) => `
          <tr>
            <td style="padding:6px 8px;border-bottom:1px solid #eef0f4;font-size:13px;color:#33415c;">${esc(l.productName)}</td>
            <td style="padding:6px 8px;border-bottom:1px solid #eef0f4;font-size:13px;color:#5b6470;text-align:center;">${l.qty}</td>
            <td style="padding:6px 8px;border-bottom:1px solid #eef0f4;font-size:13px;color:#33415c;white-space:nowrap;">${commsMoney(l.lineTotal, symbol)}</td>
          </tr>`).join('');
        const itemsTable = `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 4px;">
            <tr>
              <th align="left" style="padding:6px 8px;background:#f6f7fa;font-size:12px;color:#0f2447;border-bottom:2px solid #d9c46a;">Item</th>
              <th style="padding:6px 8px;background:#f6f7fa;font-size:12px;color:#0f2447;border-bottom:2px solid #d9c46a;">Qty</th>
              <th align="right" style="padding:6px 8px;background:#f6f7fa;font-size:12px;color:#0f2447;border-bottom:2px solid #d9c46a;">Amount</th>
            </tr>${rows}
          </table>`;
        const paidNote = sale.payments.length > 0 ? ` (${sale.payments.map((p) => `${methodLabel(p.method)} ${commsMoney(p.amount, symbol)}`).join(', ')})` : '';
        const creditNoteHtml = sale.invoice
          ? `<p style="margin:12px 0 0;"><b>On credit:</b> ${commsMoney(sale.invoice.total, symbol)}${sale.invoice.dueDate ? ` due by <b>${sale.invoice.dueDate.toISOString().slice(0, 10)}</b>` : ''} — invoice ${esc(sale.invoice.number)}.</p>`
          : '';
        email = await enqueueEmail({
          orgId,
          to: sale.customer.email,
          subject: renderTemplate(tpl.subject, { saleCode: sale.code, customerName: sale.customer.name.split(' ')[0] || sale.customer.name }),
          text: renderTemplate(`Receipt ${sale.code} — total ${commsMoney(sale.total, symbol)}${creditNote} Thank you for shopping with ${sale.org.name}.`, {}),
          html: commsEmailEnvelope(sale.org, {
            title: renderTemplate(tpl.subject, { saleCode: sale.code, customerName: sale.customer.name.split(' ')[0] || sale.customer.name }),
            bodyHtml: renderTemplate(tpl.body, {
              customerName: sale.customer.name, saleCode: sale.code, itemsTable,
              total: commsMoney(sale.total, symbol), paidNote, creditNoteHtml,
            }),
            reference: sale.code,
          }),
          category: 'SALE_RECEIPT',
          toName: sale.customer.name,
          priority: 5,
          attachments: [{ type: 'SALE_RECEIPT_PDF', refId: saleId, filename: `Receipt-${sale.code}.pdf` }],
          idempotencyKey: `sale-receipt:email:${saleId}`,
          refs: { saleId, customerId: sale.customer.id, branchId: sale.branchId },
        });
      }
    }
    return { sms, email };
  } catch (err: any) {
    console.error('[comms] sale receipt enqueue failed:', err?.message ?? err);
    return { sms: null, email: null };
  }
}

function esc(s: string | null | undefined): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------------------------------------------------------------------------
// 2. Payment confirmations — after a credit repayment records
// ---------------------------------------------------------------------------
export async function queuePaymentConfirmation(orgId: string, paymentId: string): Promise<{ sms: EnqueueOutcome | null; email: EnqueueOutcome | null }> {
  try {
    const cfg = await getAutomationConfig(orgId);
    if (!cfg.paymentConfirmation.sms && !cfg.paymentConfirmation.email) return { sms: null, email: null };
    const payment = await db.customerPayment.findUnique({
      where: { id: paymentId },
      select: {
        id: true, amount: true, method: true, reference: true, customerId: true, receivedAt: true,
        allocations: { select: { amount: true, invoice: { select: { number: true } } } },
        customer: { select: { id: true, name: true, phone: true, email: true } },
        org: { select: { name: true, phone: true, email: true, address: true, currencySymbol: true } },
      },
    });
    if (!payment) return { sms: null, email: null };
    const customer = payment.customer;
    const outstanding = await customerOutstanding(orgId, payment.customerId).catch(() => 0);
    const symbol = payment.org.currencySymbol || 'GH₵';
    const amount = commsMoney(payment.amount, symbol);
    const method = methodLabel(payment.method);
    const referenceNote = payment.reference ? `, reference ${payment.reference}` : '';
    const settledNote = outstanding <= 0 ? ' — your account is now fully settled. Thank you!' : '';
    const invoicesHtml = payment.allocations.length > 0
      ? `<table role="presentation" width="100%" style="border-collapse:collapse;margin:8px 0;"><tr><th align="left" style="padding:6px 8px;font-size:12px;color:#0f2447;border-bottom:1px solid #eef0f4;">Invoice</th><th align="right" style="padding:6px 8px;font-size:12px;color:#0f2447;border-bottom:1px solid #eef0f4;">Applied</th></tr>${payment.allocations.map((a) => `<tr><td style="padding:6px 8px;font-size:13px;color:#33415c;border-bottom:1px solid #f4f6f9;">${esc(a.invoice.number)}</td><td align="right" style="padding:6px 8px;font-size:13px;color:#33415c;border-bottom:1px solid #f4f6f9;">${commsMoney(a.amount, symbol)}</td></tr>`).join('')}</table>`
      : '';

    let sms: EnqueueOutcome | null = null;
    if (cfg.paymentConfirmation.sms && customer.phone) {
      const tpl = await resolveTemplate(orgId, 'SMS', 'PAYMENT_CONFIRMED_SMS');
      if (tpl.body) {
        sms = await enqueueSms({
          orgId,
          to: customer.phone,
          message: renderTemplate(tpl.body, {
            orgName: payment.org.name, customerName: customer.name.split(' ')[0] || customer.name,
            amount, method, referenceNote, outstanding: commsMoney(outstanding, symbol),
          }),
          category: 'PAYMENT_CONFIRMED',
          recipientName: customer.name,
          idempotencyKey: `payment-confirm:sms:${paymentId}`,
          refs: { paymentId, customerId: customer.id },
        });
      }
    }
    let email: EnqueueOutcome | null = null;
    if (cfg.paymentConfirmation.email && customer.email) {
      const tpl = await resolveTemplate(orgId, 'EMAIL', 'PAYMENT_CONFIRMED_EMAIL');
      if (tpl.body && tpl.subject) {
        email = await enqueueEmail({
          orgId,
          to: customer.email,
          subject: renderTemplate(tpl.subject, { amount }),
          text: renderTemplate(`Payment received — ${amount} (${method}${referenceNote}). Outstanding credit balance: ${commsMoney(outstanding, symbol)}.${settledNote} Thank you!`, {}),
          html: commsEmailEnvelope(payment.org, {
            title: renderTemplate(tpl.subject, { amount }),
            bodyHtml: renderTemplate(tpl.body, {
              customerName: customer.name, amount, method, referenceNote,
              outstanding: commsMoney(outstanding, symbol), settledNote, invoicesHtml,
            }),
            reference: payment.reference ?? paymentId.slice(-8).toUpperCase(),
          }),
          category: 'PAYMENT_CONFIRMED',
          toName: customer.name,
          idempotencyKey: `payment-confirm:email:${paymentId}`,
          refs: { paymentId, customerId: customer.id },
        });
      }
    }
    return { sms, email };
  } catch (err: any) {
    console.error('[comms] payment confirmation enqueue failed:', err?.message ?? err);
    return { sms: null, email: null };
  }
}

// ---------------------------------------------------------------------------
// 3. Credit reminders — daily sweep (upcoming-due + overdue, gap-throttled)
// ---------------------------------------------------------------------------
export async function runCreditReminderSweep(orgId: string, now = new Date()): Promise<{ candidates: number; queued: number }> {
  try {
    const cfg = await getAutomationConfig(orgId);
    const out = { candidates: 0, queued: 0 };
    if (!cfg.creditReminders.sms && !cfg.creditReminders.email) return out;

    const invoices = await db.invoice.findMany({
      where: {
        orgId,
        status: { in: [...OPEN_INVOICE_STATUSES] },
        dueDate: { not: null },
        customer: { isActive: true },
      },
      select: {
        id: true, number: true, total: true, amountPaid: true, dueDate: true, customerId: true,
        customer: { select: { id: true, name: true, phone: true, email: true } },
      },
      orderBy: { dueDate: 'asc' },
      take: 500,
    });
    if (invoices.length === 0) return out;

    const org = await db.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } });
    if (!org) return out;
    const upcomingUntil = new Date(now.getTime() + cfg.creditReminders.upcomingDays * 24 * 60 * 60 * 1000);
    const byCustomer = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const list = byCustomer.get(inv.customerId) ?? [];
      list.push(inv);
      byCustomer.set(inv.customerId, list);
    }

    for (const [customerId, list] of byCustomer) {
      const customer = list[0].customer;
      const symbol = org.currencySymbol || 'GH₵';
      const outstanding = await customerOutstanding(orgId, customerId).catch(() => 0);
      if (outstanding <= 0) continue;

      const overdueList = list.filter((i) => i.dueDate! < now);
      const upcomingList = list.filter((i) => i.dueDate! >= now && i.dueDate! <= upcomingUntil);
      const kinds: { kind: 'OVERDUE' | 'UPCOMING'; bucket: string; list: typeof list; dueDate: Date | null }[] = [];
      if (overdueList.length > 0) {
        const worst = overdueList[0];
        const daysOverdue = Math.max(0, Math.floor((now.getTime() - worst.dueDate!.getTime()) / 86_400_000));
        const bucket = String(Math.floor(daysOverdue / Math.max(1, cfg.creditReminders.gapDays)));
        kinds.push({ kind: 'OVERDUE', bucket, list: overdueList, dueDate: worst.dueDate });
      }
      if (upcomingList.length > 0) {
        kinds.push({ kind: 'UPCOMING', bucket: commsDateKey(upcomingList[0].dueDate!), list: upcomingList, dueDate: upcomingList[0].dueDate });
      }

      for (const k of kinds) {
        out.candidates += 1;
        const dueNote = k.kind === 'OVERDUE' ? 'Our records show a credit payment is overdue.' : 'A quick reminder:';
        const dueDateNote = k.dueDate ? ` (earliest due date: ${k.dueDate.toISOString().slice(0, 10)})` : '';
        const dueNoteSentence = k.kind === 'OVERDUE'
          ? `Your credit payment${dueDateNote} is overdue, and we would appreciate your arrangement to settle it.`
          : `Your credit payment${dueDateNote} is coming due soon.`;
        const invoicesHtml = `<table role="presentation" width="100%" style="border-collapse:collapse;margin:8px 0;"><tr><th align="left" style="padding:6px 8px;font-size:12px;color:#0f2447;border-bottom:1px solid #eef0f4;">Invoice</th><th align="left" style="padding:6px 8px;font-size:12px;color:#0f2447;border-bottom:1px solid #eef0f4;">Due date</th><th align="right" style="padding:6px 8px;font-size:12px;color:#0f2447;border-bottom:1px solid #eef0f4;">Balance</th></tr>${k.list.slice(0, 10).map((i) => `<tr><td style="padding:6px 8px;font-size:13px;color:#33415c;border-bottom:1px solid #f4f6f9;">${esc(i.number)}</td><td style="padding:6px 8px;font-size:13px;color:#33415c;border-bottom:1px solid #f4f6f9;">${i.dueDate ? i.dueDate.toISOString().slice(0, 10) : '—'}</td><td align="right" style="padding:6px 8px;font-size:13px;color:#33415c;border-bottom:1px solid #f4f6f9;">${commsMoney(i.total - i.amountPaid, symbol)}</td></tr>`).join('')}</table>`;

        if (cfg.creditReminders.sms && customer.phone) {
          const tpl = await resolveTemplate(orgId, 'SMS', 'CREDIT_REMINDER_SMS');
          if (tpl.body) {
            const r = await enqueueSms({
              orgId,
              to: customer.phone,
              message: renderTemplate(tpl.body, {
                orgName: org.name, customerName: customer.name.split(' ')[0] || customer.name,
                dueNote, dueDateNote, outstanding: commsMoney(outstanding, symbol),
              }),
              category: 'CREDIT_REMINDER',
              recipientName: customer.name,
              idempotencyKey: `credit-reminder:${k.kind}:${customerId}:${k.bucket}:sms`,
              refs: { customerId },
            });
            if (!r.duplicate) out.queued += 1;
          }
        }
        if (cfg.creditReminders.email && customer.email) {
          const tpl = await resolveTemplate(orgId, 'EMAIL', 'CREDIT_REMINDER_EMAIL');
          if (tpl.body && tpl.subject) {
            const r = await enqueueEmail({
              orgId,
              to: customer.email,
              subject: renderTemplate(tpl.subject, { dueNote: k.kind === 'OVERDUE' ? 'payment overdue' : 'coming due soon' }),
              text: renderTemplate(`${dueNoteSentence} Outstanding balance: ${commsMoney(outstanding, symbol)}.`, {}),
              html: commsEmailEnvelope(org, {
                title: k.kind === 'OVERDUE' ? 'Credit payment reminder — overdue' : 'Credit payment reminder',
                bodyHtml: renderTemplate(tpl.body, {
                  customerName: customer.name, dueNoteSentence, dueDateNote,
                  outstanding: commsMoney(outstanding, symbol), invoicesHtml,
                }),
                reference: k.list[0].number,
              }),
              category: 'CREDIT_REMINDER',
              toName: customer.name,
              idempotencyKey: `credit-reminder:${k.kind}:${customerId}:${k.bucket}:email`,
              refs: { customerId },
            });
            if (!r.duplicate) out.queued += 1;
          }
        }
      }
    }
    return out;
  } catch (err: any) {
    console.error('[comms] credit reminder sweep failed:', err?.message ?? err);
    return { candidates: 0, queued: 0 };
  }
}

// ---------------------------------------------------------------------------
// 6. Birthday greetings — daily sweep, marketing-consent gated
// ---------------------------------------------------------------------------
export async function runBirthdaySweep(orgId: string, now = new Date()): Promise<{ candidates: number; queued: number }> {
  try {
    const cfg = await getAutomationConfig(orgId);
    const out = { candidates: 0, queued: 0 };
    if (!cfg.birthdays.sms && !cfg.birthdays.email) return out;

    const org = await db.organization.findUnique({ where: { id: orgId }, select: { name: true, phone: true, email: true, address: true, currencySymbol: true } });
    if (!org) return out;
    const todaySuffix = `-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
    const year = now.getUTCFullYear();

    // POS customers with a birthday on file
    const customers = await db.customer.findMany({
      where: { orgId, isActive: true, birthday: { not: null } },
      select: { id: true, name: true, phone: true, email: true, birthday: true },
      take: 2000,
    });
    const posToday = customers.filter((c) => c.birthday && c.birthday.toISOString().slice(5, 10) === todaySuffix);
    if (posToday.length > 0) {
      const consents = await db.customerConsent.findMany({
        where: { customerId: { in: posToday.map((c) => c.id) }, type: 'MARKETING', granted: true },
        select: { customerId: true },
      });
      const allowed = new Set(consents.map((c) => c.customerId));
      for (const c of posToday) {
        if (!allowed.has(c.id)) continue;
        out.candidates += 1;
        out.queued += await sendBirthday(orgId, org, { name: c.name, phone: c.phone, email: c.email }, `birthday:cust:${c.id}:${year}`, { customerId: c.id }, cfg);
      }
    }

    // Storefront accounts
    const shopCustomers = await db.shopCustomer.findMany({
      where: { orgId, isActive: true, birthday: { not: null } },
      select: { id: true, name: true, phone: true, email: true, birthday: true },
      take: 2000,
    });
    const shopToday = shopCustomers.filter((c) => c.birthday && c.birthday.toISOString().slice(5, 10) === todaySuffix);
    if (shopToday.length > 0) {
      const consents = await db.shopCustomerConsent.findMany({
        where: { customer: { id: { in: shopToday.map((c) => c.id) } }, type: 'MARKETING', granted: true },
        select: { customerId: true },
      });
      const allowed = new Set(consents.map((c) => c.customerId));
      for (const c of shopToday) {
        if (!allowed.has(c.id)) continue;
        out.candidates += 1;
        out.queued += await sendBirthday(orgId, org, { name: c.name, phone: c.phone, email: c.email }, `birthday:shop:${c.id}:${year}`, { shopCustomerId: c.id }, cfg);
      }
    }
    return out;
  } catch (err: any) {
    console.error('[comms] birthday sweep failed:', err?.message ?? err);
    return { candidates: 0, queued: 0 };
  }
}

async function sendBirthday(
  orgId: string,
  org: { name: string; phone: string | null; email: string | null; address: string | null; currencySymbol: string },
  person: { name: string; phone: string | null; email: string | null },
  idempotencyBase: string,
  refs: { customerId?: string; shopCustomerId?: string },
  cfg: CommsAutomationConfig,
): Promise<number> {
  let queued = 0;
  const first = person.name.split(' ')[0] || person.name;
  if (cfg.birthdays.sms && person.phone) {
    const tpl = await resolveTemplate(orgId, 'SMS', 'BIRTHDAY_SMS');
    if (tpl.body) {
      const r = await enqueueSms({
        orgId, to: person.phone, category: 'BIRTHDAY', recipientName: person.name,
        message: renderTemplate(tpl.body, { orgName: org.name, customerName: first }),
        idempotencyKey: `${idempotencyBase}:sms`, refs,
      });
      if (!r.duplicate) queued += 1;
    }
  }
  if (cfg.birthdays.email && person.email) {
    const tpl = await resolveTemplate(orgId, 'EMAIL', 'BIRTHDAY_EMAIL');
    if (tpl.body && tpl.subject) {
      const r = await enqueueEmail({
        orgId, to: person.email, category: 'BIRTHDAY', toName: person.name,
        subject: renderTemplate(tpl.subject, { customerName: first }),
        text: renderTemplate(`Happy birthday ${first}! Everyone at ${org.name} wishes you a wonderful day.`, {}),
        html: commsEmailEnvelope(org, {
          title: renderTemplate(tpl.subject, { customerName: first }),
          bodyHtml: renderTemplate(tpl.body, { customerName: first, orgName: org.name }),
        }),
        idempotencyKey: `${idempotencyBase}:email`, refs,
      });
      if (!r.duplicate) queued += 1;
    }
  }
  return queued;
}

// ---------------------------------------------------------------------------
// 5. Expiring-stock alerts — daily staff sweep (through notify(), so the
//    admin's per-event In-app/Email/SMS delivery methods all apply)
// ---------------------------------------------------------------------------
export async function runExpiryAlertSweep(orgId: string, now = new Date()): Promise<{ batches: number; alerts: number }> {
  try {
    const cfg = await getAutomationConfig(orgId);
    if (!cfg.expiring.enabled) return { batches: 0, alerts: 0 };
    const until = new Date(now.getTime() + cfg.expiring.days * 24 * 60 * 60 * 1000);
    const batches = await db.stockBatch.findMany({
      where: {
        status: 'ACTIVE',
        qtyRemaining: { gt: 0 },
        expiryDate: { not: null, gte: now, lte: until },
        product: { isActive: true, orgId },
      },
      select: {
        id: true, batchNumber: true, expiryDate: true, qtyRemaining: true,
        product: { select: { id: true, name: true, sku: true } },
      },
      orderBy: { expiryDate: 'asc' },
      take: 200,
    });
    const dateKey = commsDateKey(now);
    let alerts = 0;
    for (const b of batches) {
      await notify({
        orgId,
        event: 'EXPIRING_STOCK',
        title: `Expiring soon: ${b.product.name}`,
        body: `${b.qtyRemaining} unit(s) of ${b.product.name}${b.product.sku ? ` (SKU ${b.product.sku})` : ''} in batch ${b.batchNumber} expire on ${b.expiryDate!.toISOString().slice(0, 10)} — within ${cfg.expiring.days} days. Plan a markdown, promotion or supplier return.`,
        link: '#batches',
        dedupKey: `EXPIRING_STOCK:${b.id}:${dateKey}`, // once per batch per day; unresolved = re-alerts tomorrow
      });
      alerts += 1;
    }
    return { batches: batches.length, alerts };
  } catch (err: any) {
    console.error('[comms] expiry sweep failed:', err?.message ?? err);
    return { batches: 0, alerts: 0 };
  }
}

/** The daily orchestrator (cron + first-tick fallback): all scheduled jobs. */
export async function runDailyCommsJobs(orgId: string, now = new Date()) {
  const [credit, birthdays, expiry] = await Promise.all([
    runCreditReminderSweep(orgId, now),
    runBirthdaySweep(orgId, now),
    runExpiryAlertSweep(orgId, now),
  ]);
  return { credit, birthdays, expiry };
}
