// Repent Enterprise — message templates (Task 81). Developed and Powered by
// KINGSTECH PLC.
//
// Every automated send resolves its copy through a template: the org's
// MessageTemplate row (admin-editable, seeded on first visit of the
// Templates screen) or — when no row exists — the in-memory BUILT_IN default
// below. A missing/deactivated row therefore NEVER blocks a send.
//
//   - channel: SMS | EMAIL (each channel keeps its own template + subject).
//   - body: {{placeholder}} tokens resolved at render time (renderTemplate in
//     types.ts); unknown tokens render as empty, never crash a send.
//   - The existing order-lifecycle copy (Task 48) and digest copy (Task 60)
//     are preserved VERBATIM as built-in defaults — admin edits since are
//     honoured through their saved rows.
//   - Email bodies are the INNER HTML; commsEmailEnvelope() adds the branded
//     responsive wrapper (navy/gold identity, org contact footer, marketing
//     consent line where applicable, KINGSTECH credit).
import { db } from '@/lib/db';

export type BuiltInTemplate = {
  channel: 'SMS' | 'EMAIL';
  code: string;
  name: string;
  category: string;
  description?: string;
  subject?: string; // EMAIL only
  body: string;
};

export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
  // ---- 1. Sales receipts (POS sale completed) ----
  {
    channel: 'SMS',
    code: 'SALE_RECEIPT_SMS',
    name: 'Sales receipt (SMS)',
    category: 'SALE_RECEIPT',
    description: 'Sent to the customer right after a POS sale completes.',
    body: '{{orgName}}: Thank you {{customerName}}! Receipt {{saleCode}} — {{itemCount}} item(s), total {{total}}.{{creditNote}} Keep your receipt safe. Shop with us again!',
  },
  {
    channel: 'EMAIL',
    code: 'SALE_RECEIPT_EMAIL',
    name: 'Sales receipt (email)',
    category: 'SALE_RECEIPT',
    description: 'Branded receipt with the full basket and a PDF receipt attached.',
    subject: 'Your receipt {{saleCode}} — thank you, {{customerName}}!',
    body: '<p style="margin:0 0 10px;">Thank you for shopping with us, {{customerName}}. Your purchase <b>{{saleCode}}</b> is confirmed — the full basket is below and a PDF receipt is attached for your records.</p>{{itemsTable}}<p style="margin:14px 0 0;">Total paid: <b>{{total}}</b>{{paidNote}}</p>{{creditNoteHtml}}',
  },

  // ---- 2. Payment confirmations (credit repayment recorded) ----
  {
    channel: 'SMS',
    code: 'PAYMENT_CONFIRMED_SMS',
    name: 'Payment confirmation (SMS)',
    category: 'PAYMENT_CONFIRMED',
    description: 'Confirms a recorded credit repayment and the outstanding balance.',
    body: '{{orgName}}: Payment received — {{amount}} via {{method}}{{referenceNote}}. Thank you {{customerName}}! Outstanding credit balance: {{outstanding}}.',
  },
  {
    channel: 'EMAIL',
    code: 'PAYMENT_CONFIRMED_EMAIL',
    name: 'Payment confirmation (email)',
    category: 'PAYMENT_CONFIRMED',
    description: 'Branded payment confirmation with reference and balance.',
    subject: 'Payment received — {{amount}}',
    body: '<p style="margin:0 0 10px;">Hello {{customerName}},</p><p style="margin:0 0 10px;">We have received your payment of <b>{{amount}}</b> ({{method}}{{referenceNote}}). Thank you!</p><p style="margin:0 0 10px;">Outstanding credit balance: <b>{{outstanding}}</b>{{settledNote}}</p>{{invoicesHtml}}',
  },

  // ---- 3. Credit reminders (scheduled sweeps) ----
  {
    channel: 'SMS',
    code: 'CREDIT_REMINDER_SMS',
    name: 'Credit reminder (SMS)',
    category: 'CREDIT_REMINDER',
    description: 'Upcoming-due and overdue reminders share this template via {{dueNote}}.',
    body: '{{orgName}}: {{dueNote}} your credit balance is {{outstanding}}{{dueDateNote}}. Kindly arrange payment to keep your account in good standing. Thank you, {{customerName}}!',
  },
  {
    channel: 'EMAIL',
    code: 'CREDIT_REMINDER_EMAIL',
    name: 'Credit reminder (email)',
    category: 'CREDIT_REMINDER',
    description: 'Branded reminder listing the open invoices and their due dates.',
    subject: 'Your credit account — {{dueNote}}',
    body: '<p style="margin:0 0 10px;">Hello {{customerName}},</p><p style="margin:0 0 10px;">{{dueNoteSentence}} Your current credit balance with us is <b>{{outstanding}}</b>.{{dueDateNote}}</p>{{invoicesHtml}}<p style="margin:14px 0 0;">If you have already arranged payment, please ignore this reminder — thank you for your business!</p>',
  },

  // ---- 4. Order lifecycle (Task 48 copy preserved verbatim) ----
  {
    channel: 'SMS',
    code: 'ORDER_PLACED_SMS',
    name: 'Order placed (SMS)',
    category: 'ORDER_LIFECYCLE',
    description: 'Task 48 customer copy — kept exactly as the live flow sends it.',
    body: '{{orgName}}: Order {{number}} received — {{total}}{{feeNote}}.{{discountNote}}{{promoNote}} We will call you shortly to confirm. Thank you!',
  },
  {
    channel: 'SMS',
    code: 'ORDER_CONFIRMED_SMS',
    name: 'Order confirmed (SMS)',
    category: 'ORDER_LIFECYCLE',
    body: '{{orgName}}: Order {{number}} ({{total}}) is confirmed{{confirmNote}}. We will call you to arrange {{arrangement}}.',
  },
  {
    channel: 'SMS',
    code: 'ORDER_READY_SMS',
    name: 'Order ready (SMS)',
    category: 'ORDER_LIFECYCLE',
    body: '{{orgName}}: Order {{number}} is {{readyNote}}. See you soon!',
  },
  {
    channel: 'SMS',
    code: 'ORDER_COMPLETED_SMS',
    name: 'Order completed (SMS)',
    category: 'ORDER_LIFECYCLE',
    body: '{{orgName}}: Order {{number}} is completed — thank you for shopping with us!',
  },
  {
    channel: 'SMS',
    code: 'ORDER_CANCELLED_SMS',
    name: 'Order cancelled (SMS)',
    category: 'ORDER_LIFECYCLE',
    body: '{{orgName}}: Order {{number}} was cancelled{{cancelReasonNote}}. Contact us if you have questions.',
  },
  {
    channel: 'EMAIL',
    code: 'ORDER_LIFECYCLE_EMAIL',
    name: 'Order update (email)',
    category: 'ORDER_LIFECYCLE',
    description: 'One email template for every order step — the step arrives as {{heading}}/{{bodyHtml}}.',
    subject: 'Order {{number}} — {{heading}}',
    body: '{{bodyHtml}}',
  },

  // ---- 5. Staff alerts (the notify() outbound legs) ----
  {
    channel: 'SMS',
    code: 'STAFF_ALERT_SMS',
    name: 'Staff alert (SMS)',
    category: 'STAFF_ALERT',
    description: 'The admin-channel SMS for inventory/system events.',
    body: '{{title}} — {{body}}',
  },
  {
    channel: 'EMAIL',
    code: 'STAFF_ALERT_EMAIL',
    name: 'Staff alert (email)',
    category: 'STAFF_ALERT',
    description: 'The admin-channel email for inventory/system events.',
    subject: '{{title}} — {{orgName}}',
    body: '{{bodyHtml}}',
  },

  // ---- 6. Birthday greetings (marketing-consent gated) ----
  {
    channel: 'SMS',
    code: 'BIRTHDAY_SMS',
    name: 'Birthday greeting (SMS)',
    category: 'BIRTHDAY',
    description: 'Sent once per customer per birthday, only with marketing consent on file.',
    body: '{{orgName}}: Happy birthday {{customerName}}! We are celebrating you today — enjoy your special day and shop with us soon!',
  },
  {
    channel: 'EMAIL',
    code: 'BIRTHDAY_EMAIL',
    name: 'Birthday greeting (email)',
    category: 'BIRTHDAY',
    subject: 'Happy birthday, {{customerName}}!',
    body: '<p style="margin:0 0 10px;">Happy birthday {{customerName}}!</p><p style="margin:0 0 10px;">Everyone at {{orgName}} wishes you a wonderful day and a blessed year ahead. Thank you for being part of our family.</p><p style="margin:14px 0 0;">With love,<br/>{{orgName}}</p>',
  },

  // ---- Daily digest (Task 60 copy preserved) ----
  {
    channel: 'SMS',
    code: 'DIGEST_SMS',
    name: 'Daily sales digest (SMS)',
    category: 'DIGEST',
    body: '{{body}}',
  },
  {
    channel: 'EMAIL',
    code: 'DIGEST_EMAIL',
    name: 'Daily sales digest (email)',
    category: 'DIGEST',
    subject: '{{title}} — {{orgName}}',
    body: '{{bodyHtml}}',
  },

  // ---- Test deliveries ----
  {
    channel: 'SMS',
    code: 'TEST_SMS',
    name: 'Test delivery (SMS)',
    category: 'TEST',
    body: '{{body}}',
  },
  {
    channel: 'EMAIL',
    code: 'TEST_EMAIL',
    name: 'Test delivery (email)',
    category: 'TEST',
    subject: '{{title}} — {{orgName}}',
    body: '{{bodyHtml}}',
  },

  // ---- Campaign starter copy (editable per campaign; this is the default) ----
  {
    channel: 'SMS',
    code: 'CAMPAIGN_SMS',
    name: 'Campaign starter (SMS)',
    category: 'CAMPAIGN',
    description: 'Default SMS copy for new campaigns — each campaign snapshots its own editable text.',
    body: '{{orgName}}: {{message}} Reply STOP to opt out.',
  },
  {
    channel: 'EMAIL',
    code: 'CAMPAIGN_EMAIL',
    name: 'Campaign starter (email)',
    category: 'CAMPAIGN',
    description: 'Default email copy for new campaigns — each campaign snapshots its own editable text.',
    subject: '{{orgName}} — {{subject}}',
    body: '<p style="margin:0 0 10px;">Hello {{customerName}},</p>{{messageHtml}}<p style="margin:14px 0 0;">— {{orgName}}</p>',
  },
];

export function builtInFor(channel: string, code: string): BuiltInTemplate | undefined {
  return BUILT_IN_TEMPLATES.find((t) => t.channel === channel && t.code === code);
}

/**
 * Materialises the built-in template rows for an org (idempotent) so the
 * Templates screen can offer them for editing. Existing rows are NEVER
 * overwritten — an admin's edits always win.
 */
export async function ensureBuiltInTemplates(orgId: string): Promise<void> {
  const existing = await db.messageTemplate.findMany({
    where: { orgId, isBuiltIn: true },
    select: { channel: true, code: true },
  });
  const have = new Set(existing.map((r) => `${r.channel}:${r.code}`));
  const missing = BUILT_IN_TEMPLATES.filter((t) => !have.has(`${t.channel}:${t.code}`));
  if (missing.length === 0) return;
  await db.messageTemplate.createMany({
    data: missing.map((t) => ({
      orgId,
      channel: t.channel,
      code: t.code,
      name: t.name,
      category: t.category,
      description: t.description ?? null,
      subject: t.subject ?? null,
      body: t.body,
      isBuiltIn: true,
      isActive: true,
    })),
    skipDuplicates: true,
  });
}

export type ResolvedTemplate = { subject: string | null; body: string; fromDb: boolean };

/**
 * Resolution order: the org's ACTIVE template row, else the in-memory
 * built-in default. A deactivated row with no built-in fallback resolves to
 * body '' so the caller can skip honestly (never send the raw template text).
 */
export async function resolveTemplate(orgId: string, channel: 'SMS' | 'EMAIL', code: string): Promise<ResolvedTemplate> {
  const row = await db.messageTemplate.findUnique({
    where: { orgId_channel_code: { orgId, channel, code } },
    select: { subject: true, body: true, isActive: true },
  });
  if (row && row.isActive) return { subject: row.subject, body: row.body, fromDb: true };
  const def = builtInFor(channel, code);
  if (def) return { subject: def.subject ?? null, body: def.body, fromDb: false };
  return { subject: null, body: '', fromDb: false };
}

// ---------------------------------------------------------------------------
// Branded email wrapper — professional, mobile-responsive (table layout, safe
// for every mail client), REPENT ENTERPRISE identity, org contact footer and
// the mandatory marketing-consent line for promotional sends.
// ---------------------------------------------------------------------------
export function commsEmailEnvelope(
  org: { name: string; phone?: string | null; email?: string | null; address?: string | null; currencySymbol?: string },
  opts: { title: string; bodyHtml: string; unsubscribeUrl?: string | null; reference?: string | null; isMarketing?: boolean },
): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const contactBits = [org.address, org.phone, org.email].filter(Boolean).map((v) => esc(String(v))).join(' &middot; ');
  return `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:0;background:#eef0f4;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f4;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e5ea;">
        <tr><td style="background:#0f2447;padding:22px 28px;">
          <p style="margin:0;color:#ffffff;font-size:19px;font-weight:700;font-family:Arial,Helvetica,sans-serif;letter-spacing:0.2px;">${esc(org.name)}</p>
          <p style="margin:4px 0 0;color:#d9c46a;font-size:11px;font-family:Arial,Helvetica,sans-serif;text-transform:uppercase;letter-spacing:1.4px;">POS &amp; Retail Management System</p>
        </td></tr>
        <tr><td style="height:3px;background:#d9c46a;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:26px 28px 6px;font-family:Arial,Helvetica,sans-serif;">
          <h2 style="margin:0 0 14px;font-size:19px;color:#0f2447;">${esc(opts.title)}</h2>
          <div style="font-size:14px;color:#33415c;line-height:1.65;">${opts.bodyHtml}</div>
        </td></tr>
        ${opts.reference ? `<tr><td style="padding:12px 28px 22px;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#f6f7fa;border:1px solid #e6e9ef;border-radius:8px;"><tr><td style="padding:10px 14px;font-size:12px;color:#5b6470;">Reference: <b style="color:#0f2447;">${esc(opts.reference)}</b></td></tr></table></td></tr>` : ''}
        <tr><td style="padding:16px 28px;border-top:1px solid #eef0f4;font-size:12px;color:#7c8698;font-family:Arial,Helvetica,sans-serif;">
          ${contactBits ? `<p style="margin:0 0 6px;">${contactBits}</p>` : ''}
          <p style="margin:0;">Sent automatically by ${esc(org.name)} &middot; Developed and Powered by <span style="color:#b3942a;font-weight:600;">KINGSTECH PLC</span></p>
          ${opts.isMarketing || opts.unsubscribeUrl
            ? `<p style="margin:8px 0 0;font-size:11px;color:#98a1b0;">You receive marketing emails because you opted in at ${esc(org.name)}. <a href="${esc(opts.unsubscribeUrl ?? '#')}" style="color:#98a1b0;text-decoration:underline;">Unsubscribe</a> at any time.</p>`
            : ''}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}
