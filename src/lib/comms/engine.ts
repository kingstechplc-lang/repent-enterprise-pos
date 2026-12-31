// Repent Enterprise — the unified communication engine (Task 81): the
// durable SmsMessage/EmailMessage outbox + bounded worker + retry + delivery
// reconciliation. Developed and Powered by KINGSTECH PLC.
//
// ARCHITECTURE (master-prompt §5/§11 — preserve + improve, never regress):
//   - ENQUEUE is a local DB write (transactional-outbox): POS sales,
//     payments, order transitions and digests NEVER block or fail because a
//     provider is down — the message is durably queued with full refs.
//   - PROCESSING is claim-based and idempotent: each row is claimed by an
//     atomic compare-and-set (status QUEUED/RETRYING → SENDING) so two lambdas
//     can never double-send; a worker that dies mid-send leaves a stale
//     SENDING row which the next pass re-claims after SENDING_STALE_MS.
//   - RETRIES: exponential backoff (1m → 5m → 25m → 2h), max 4 attempts, then
//     DEAD-letter (manual Retry from the queue screen). TERMINAL provider
//     rejections (auth / balance / validation) are never blind-retried.
//   - WORKER SURFACES: (1) the staff bell poll's after() tick — near-realtime
//     while anyone is signed in; (2) the daily /api/cron/comms sweep — the
//     bounded catch-up for after-hours and NOT_CONFIGURED recovery (rows from
//     the last 48h auto-retry once credentials exist).
//   - HONESTY: plain SMTP has no DLR — email is SENT (accepted), never
//     DELIVERED; SMS reaches DELIVERED only via the Arkesel message-report
//     poll or the signed webhook.
//   - Every terminal outcome is mirrored onto the linked staff Notification
//     row (emailStatus/smsStatus, the long-standing badge contract) and
//     aggregated onto the originating campaign.
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { sendEmail, smtpConfigured, smtpFromAddress, type EmailAttachment } from '@/lib/email';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';
import { arkeselApiKey, arkeselSenderId, arkeselSend, arkeselMessageReports, normalizeDeliveryStatus, arkeselSandbox } from '@/lib/comms/arkesel';
import {
  SMS_MAX_CHARS, EMAIL_BODY_SNAPSHOT_MAX, SMS_MAX_ATTEMPTS, EMAIL_MAX_ATTEMPTS,
  RETRY_BACKOFF_MS, SENDING_STALE_MS, toArkeselE164, isValidEmail, smsSegments,
} from '@/lib/comms/types';

// ---------------------------------------------------------------------------
// Shared reference fields — PLAIN ids everywhere (money records never cascade)
// ---------------------------------------------------------------------------
export type MessageRefs = {
  branchId?: string | null;
  saleId?: string | null;
  orderId?: string | null;
  paymentId?: string | null;
  campaignId?: string | null;
  customerId?: string | null;
  shopCustomerId?: string | null;
  subscriberId?: string | null; // Task 84 — SiteSubscriber (newsletter campaigns)
  userId?: string | null;
  notificationId?: string | null;
};

export type EnqueueOutcome = {
  id: string | null;
  status: string;
  /** true when an idempotency-keyed twin already existed (nothing queued) */
  duplicate?: boolean;
  reason?: string;
};

// ---------------------------------------------------------------------------
// Enqueue
// ---------------------------------------------------------------------------
export async function enqueueSms(opts: {
  orgId: string;
  to: string; // any Ghana format — normalized to Arkesel E.164 at the row level
  message: string;
  category: string;
  recipientName?: string | null;
  idempotencyKey?: string | null;
  scheduledAt?: Date | null;
  priority?: number;
  refs?: MessageRefs;
}): Promise<EnqueueOutcome> {
  const recipient = toArkeselE164(opts.to ?? '');
  const message = String(opts.message ?? '').slice(0, SMS_MAX_CHARS);
  if (!recipient) return { id: null, status: 'INVALID_PHONE', reason: 'Not a normalizable Ghana phone number.' };

  // Idempotency: an existing twin (any live/terminal state except CANCELLED)
  // means this event already queued its SMS — never duplicate.
  if (opts.idempotencyKey) {
    const existing = await db.smsMessage.findUnique({ where: { idempotencyKey: opts.idempotencyKey }, select: { id: true, status: true } });
    if (existing && existing.status !== 'CANCELLED') return { id: existing.id, status: existing.status, duplicate: true };
  }
  const refs = opts.refs ?? {};
  try {
    const row = await db.smsMessage.create({
      data: {
        orgId: opts.orgId,
        category: opts.category,
        recipient,
        recipientName: opts.recipientName?.slice(0, 120) ?? null,
        message,
        senderId: arkeselSenderId(),
        segments: smsSegments(message),
        status: 'QUEUED',
        priority: opts.priority ?? 0,
        scheduledAt: opts.scheduledAt ?? null,
        idempotencyKey: opts.idempotencyKey ?? null,
        ...refsField(refs),
      },
      select: { id: true },
    });
    return { id: row.id, status: 'QUEUED' };
  } catch (err: any) {
    // Unique-violation on idempotencyKey = a parallel enqueue of the same event.
    if (String(err?.code) === 'P2002') return { id: null, status: 'QUEUED', duplicate: true };
    console.error('[comms] sms enqueue failed:', err?.message ?? err);
    return { id: null, status: 'FAILED', reason: String(err?.message ?? err).slice(0, 160) };
  }
}

export async function enqueueEmail(opts: {
  orgId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  category: string;
  toName?: string | null;
  attachments?: { type: string; refId: string; filename: string }[] | null;
  idempotencyKey?: string | null;
  scheduledAt?: Date | null;
  priority?: number;
  refs?: MessageRefs;
}): Promise<EnqueueOutcome> {
  const to = String(opts.to ?? '').trim().toLowerCase();
  if (!isValidEmail(to)) return { id: null, status: 'INVALID', reason: 'Not a valid email address.' };
  const subject = String(opts.subject ?? '').slice(0, 240);
  if (!subject) return { id: null, status: 'INVALID', reason: 'Empty subject.' };
  if (opts.idempotencyKey) {
    const existing = await db.emailMessage.findUnique({ where: { idempotencyKey: opts.idempotencyKey }, select: { id: true, status: true } });
    if (existing && existing.status !== 'CANCELLED') return { id: existing.id, status: existing.status, duplicate: true };
  }
  const refs = opts.refs ?? {};
  try {
    const row = await db.emailMessage.create({
      data: {
        orgId: opts.orgId,
        category: opts.category,
        toEmail: to,
        toName: opts.toName?.slice(0, 120) ?? null,
        subject,
        bodyText: String(opts.text ?? '').slice(0, EMAIL_BODY_SNAPSHOT_MAX),
        bodyHtml: opts.html,
        attachments: opts.attachments && opts.attachments.length > 0 ? JSON.stringify(opts.attachments.slice(0, 5)) : null,
        fromAddress: smtpConfigured() ? smtpFromAddress() : null,
        status: 'QUEUED',
        priority: opts.priority ?? 0,
        scheduledAt: opts.scheduledAt ?? null,
        idempotencyKey: opts.idempotencyKey ?? null,
        ...refsField(refs),
      },
      select: { id: true },
    });
    return { id: row.id, status: 'QUEUED' };
  } catch (err: any) {
    if (String(err?.code) === 'P2002') return { id: null, status: 'QUEUED', duplicate: true };
    console.error('[comms] email enqueue failed:', err?.message ?? err);
    return { id: null, status: 'FAILED', reason: String(err?.message ?? err).slice(0, 160) };
  }
}

function refsField(refs: MessageRefs) {
  return {
    branchId: refs.branchId ?? null,
    saleId: refs.saleId ?? null,
    orderId: refs.orderId ?? null,
    paymentId: refs.paymentId ?? null,
    campaignId: refs.campaignId ?? null,
    customerId: refs.customerId ?? null,
    shopCustomerId: refs.shopCustomerId ?? null,
    subscriberId: refs.subscriberId ?? null,
    userId: refs.userId ?? null,
    notificationId: refs.notificationId ?? null,
  };
}

// ---------------------------------------------------------------------------
// The worker
// ---------------------------------------------------------------------------
export type QueueRunSummary = {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  dead: number;
  notConfigured: number;
  invalid: number;
  sweptStale: number;
  requeuedNotConfigured: number;
};

const DUE_CLAIMABLE = ['QUEUED', 'RETRYING'] as const;

/** Returns true when the row's id was atomically claimed for this worker. */
async function claimRow(model: 'sms' | 'email', id: string, staleBefore: Date): Promise<boolean> {
  const due = {
    status: { in: [...DUE_CLAIMABLE] },
    OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }],
    AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] }],
  };
  const stale = { status: 'SENDING', lastAttemptAt: { lt: staleBefore } };
  if (model === 'sms') {
    const r1 = await db.smsMessage.updateMany({ where: { id, ...due }, data: { status: 'SENDING', lastAttemptAt: new Date() } });
    if (r1.count === 1) return true;
    const r2 = await db.smsMessage.updateMany({ where: { id, ...stale }, data: { status: 'SENDING', lastAttemptAt: new Date() } });
    return r2.count === 1;
  }
  const e1 = await db.emailMessage.updateMany({ where: { id, ...due }, data: { status: 'SENDING', lastAttemptAt: new Date() } });
  if (e1.count === 1) return true;
  const e2 = await db.emailMessage.updateMany({ where: { id, ...stale }, data: { status: 'SENDING', lastAttemptAt: new Date() } });
  return e2.count === 1;
}

/**
 * Process due outbox rows. `orgId` scopes to one org (the in-app tick);
 * omitting it sweeps across orgs (the cron path). `sweep=true` additionally
 * re-arms NOT_CONFIGURED rows from the last 48h once the channel is
 * configured — the honest recovery path when credentials arrive late.
 */
export async function processCommsQueue(opts: { orgId?: string; max?: number; sweep?: boolean; timeBudgetMs?: number } = {}): Promise<QueueRunSummary> {
  const max = Math.min(60, Math.max(1, opts.max ?? 10));
  const budget = opts.timeBudgetMs ?? (opts.orgId ? 20_000 : 50_000);
  const out: QueueRunSummary = { claimed: 0, sent: 0, retried: 0, failed: 0, dead: 0, notConfigured: 0, invalid: 0, sweptStale: 0, requeuedNotConfigured: 0 };
  const startedAt = Date.now();
  const staleBefore = new Date(Date.now() - SENDING_STALE_MS);
  const processed = new Set<string>();

  try {
    // --- sweep-only recovery passes ---------------------------------------
    const staleWhere = { status: 'SENDING', lastAttemptAt: { lt: staleBefore }, ...(opts.orgId ? { orgId: opts.orgId } : {}) };
    const [staleSms, staleEmail] = await Promise.all([
      db.smsMessage.updateMany({ where: staleWhere, data: { status: 'RETRYING', nextRetryAt: new Date() } }),
      db.emailMessage.updateMany({ where: staleWhere, data: { status: 'RETRYING', nextRetryAt: new Date() } }),
    ]);
    out.sweptStale = staleSms.count + staleEmail.count;

    if (opts.sweep) {
      const since = new Date(Date.now() - 48 * 60 * 60 * 1000);
      const nc = { status: 'NOT_CONFIGURED', createdAt: { gte: since }, ...(opts.orgId ? { orgId: opts.orgId } : {}) };
      if (arkeselApiKey() && arkeselSenderId()) {
        const r = await db.smsMessage.updateMany({ where: nc, data: { status: 'QUEUED', attempts: 0, nextRetryAt: null } });
        out.requeuedNotConfigured += r.count;
      }
      if (smtpConfigured()) {
        const r = await db.emailMessage.updateMany({ where: nc, data: { status: 'QUEUED', attempts: 0, nextRetryAt: null } });
        out.requeuedNotConfigured += r.count;
      }
    }

    // --- candidates ---------------------------------------------------------
    const dueWhere = {
      status: { in: [...DUE_CLAIMABLE] },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: new Date() } }],
      AND: [{ OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] }],
      ...(opts.orgId ? { orgId: opts.orgId } : {}),
    };
    const [smsRows, emailRows] = await Promise.all([
      db.smsMessage.findMany({ where: dueWhere, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }], take: max, select: { id: true, orgId: true } }),
      db.emailMessage.findMany({ where: dueWhere, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }], take: max, select: { id: true, orgId: true } }),
    ]);

    // Claims first (so a second worker sees none of these), then send.
    const claimed: { model: 'sms' | 'email'; id: string; orgId: string }[] = [];
    for (const r of smsRows) if (await claimRow('sms', r.id, staleBefore)) claimed.push({ model: 'sms', id: r.id, orgId: r.orgId });
    for (const r of emailRows) if (await claimRow('email', r.id, staleBefore)) claimed.push({ model: 'email', id: r.id, orgId: r.orgId });

    // Credentials per org (cached loader — one hit per org per TTL window).
    const orgs = [...new Set(claimed.map((c) => c.orgId))];
    for (const org of orgs) {
      try { await ensureIntegrationCredentials(org); } catch { /* env-only view */ }
    }

    for (const c of claimed) {
      if (Date.now() - startedAt > budget) break; // leave the rest for the next tick
      out.claimed += 1;
      processed.add(`${c.model}:${c.id}`);
      try {
        if (c.model === 'sms') {
          const row = await db.smsMessage.findUnique({ where: { id: c.id } });
          if (!row || row.status !== 'SENDING') continue;
          const r = await sendSmsRow(row);
          out[r.kind] += 1;
        } else {
          const row = await db.emailMessage.findUnique({ where: { id: c.id } });
          if (!row || row.status !== 'SENDING') continue;
          const r = await sendEmailRow(row);
          out[r.kind] += 1;
        }
      } catch (err: any) {
        // A worker bug must never break the batch — park the row for retry.
        console.error(`[comms] worker error on ${c.model} ${c.id}:`, err?.message ?? err);
        try {
          if (c.model === 'sms') await db.smsMessage.update({ where: { id: c.id }, data: { status: 'RETRYING', nextRetryAt: new Date(Date.now() + 60_000) } });
          else await db.emailMessage.update({ where: { id: c.id }, data: { status: 'RETRYING', nextRetryAt: new Date(Date.now() + 60_000) } });
        } catch { /* last resort already logged */ }
      }
    }

    // Claimed-but-unprocessed (time budget hit, or rows lost mid-batch): hand
    // them straight back so no message sits parked in SENDING.
    for (const c of claimed) {
      if (processed.has(`${c.model}:${c.id}`)) continue;
      try {
        if (c.model === 'sms') await db.smsMessage.updateMany({ where: { id: c.id, status: 'SENDING' }, data: { status: 'RETRYING', nextRetryAt: new Date() } });
        else await db.emailMessage.updateMany({ where: { id: c.id, status: 'SENDING' }, data: { status: 'RETRYING', nextRetryAt: new Date() } });
      } catch { /* logged by the pass guard */ }
    }
  } catch (err: any) {
    console.error('[comms] queue pass failed:', err?.message ?? err);
  }
  return out;
}

type SmsRow = { id: string; orgId: string; recipient: string; recipientName: string | null; message: string; campaignId: string | null; notificationId: string | null; attempts: number };

async function sendSmsRow(row: SmsRow): Promise<{ kind: 'sent' | 'retried' | 'failed' | 'dead' | 'notConfigured' | 'invalid' }> {
  if (!arkeselApiKey() || !arkeselSenderId()) {
    await finishSms(row.id, 'NOT_CONFIGURED', 'SMS_API_KEY / SMS_SENDER_ID are not configured — nothing was sent.');
    return { kind: 'notConfigured' };
  }
  const result = await arkeselSend({ recipients: [row.recipient], message: row.message });
  // The gateway itself refused this number — never call it "sent". This
  // check comes FIRST because the v2 send answers 200-success with a mixed
  // result: accepted rows in `data` and refused ones in `invalid_numbers`.
  if (result.invalidNumbers.some((n) => n.replace(/^\+/, '') === row.recipient)) {
    await finishSms(row.id, 'INVALID_PHONE', 'The gateway rejected the number as invalid.');
    return { kind: 'invalid' };
  }
  if (result.status === 'SENT') {
    const ref = result.messageIds.find((m) => m.recipient === row.recipient)?.id ?? null;
    await finishSms(row.id, 'SENT', null, {
      providerRef: ref,
      sentAt: new Date(),
      error: null,
      ...(arkeselSandbox() ? { error: 'SANDBOX — accepted by Arkesel but not delivered to any network.' } : {}),
    });
    return { kind: 'sent' };
  }
  const attempts = row.attempts + 1;
  if (result.failureKind === 'RETRYABLE' && attempts < SMS_MAX_ATTEMPTS) {
    await db.smsMessage.update({
      where: { id: row.id },
      data: { status: 'RETRYING', attempts, error: (result.error ?? '').slice(0, 400), nextRetryAt: new Date(Date.now() + RETRY_BACKOFF_MS[Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1)]) },
    });
    return { kind: 'retried' };
  }
  const dead = attempts >= SMS_MAX_ATTEMPTS;
  await finishSms(row.id, dead ? 'DEAD' : 'FAILED', `${result.error ?? 'Gateway error.'}${dead ? ` (gave up after ${attempts} attempts)` : ''}`, { attempts });
  await audit({
    orgId: row.orgId,
    action: dead ? 'comms.sms.dead' : 'comms.sms.failed',
    entityType: 'SmsMessage',
    entityId: row.id,
    outcome: 'FAILURE',
    reason: (result.error ?? '').slice(0, 200),
    meta: { recipient: row.recipient, category: 'SMS', attempts },
  });
  return { kind: dead ? 'dead' : 'failed' };
}

type EmailRow = {
  id: string; orgId: string; toEmail: string; toName: string | null; subject: string;
  bodyText: string | null; bodyHtml: string | null; attachments: string | null;
  campaignId: string | null; notificationId: string | null; attempts: number;
};

async function sendEmailRow(row: EmailRow): Promise<{ kind: 'sent' | 'retried' | 'failed' | 'dead' | 'notConfigured' | 'invalid' }> {
  if (!smtpConfigured()) {
    await finishEmail(row.id, 'NOT_CONFIGURED', 'SMTP is not configured (SMTP_HOST/PORT/USER/PASS) — nothing was sent.');
    return { kind: 'notConfigured' };
  }
  const attachments = await buildAttachments(row.orgId, row.attachments);
  const result = await sendEmail({
    to: [row.toEmail],
    subject: row.subject,
    text: row.bodyText ?? row.subject,
    html: row.bodyHtml ?? undefined,
    attachments,
  });
  if (result.status === 'SENT') {
    await finishEmail(row.id, 'SENT', null, { providerRef: result.messageId ?? null, sentAt: new Date(), error: null });
    return { kind: 'sent' };
  }
  if (result.status === 'NOT_CONFIGURED') {
    await finishEmail(row.id, 'NOT_CONFIGURED', 'SMTP is not configured — nothing was sent.');
    return { kind: 'notConfigured' };
  }
  const attempts = row.attempts + 1;
  const retryable = !/auth|credential|535|authentication/i.test(result.error ?? '');
  if (retryable && attempts < EMAIL_MAX_ATTEMPTS) {
    await db.emailMessage.update({
      where: { id: row.id },
      data: { status: 'RETRYING', attempts, error: (result.error ?? '').slice(0, 400), nextRetryAt: new Date(Date.now() + RETRY_BACKOFF_MS[Math.min(attempts - 1, RETRY_BACKOFF_MS.length - 1)]) },
    });
    return { kind: 'retried' };
  }
  const dead = attempts >= EMAIL_MAX_ATTEMPTS;
  await finishEmail(row.id, dead ? 'DEAD' : 'FAILED', `${result.error ?? 'SMTP error.'}${dead ? ` (gave up after ${attempts} attempts)` : ''}`);
  await audit({
    orgId: row.orgId,
    action: dead ? 'comms.email.dead' : 'comms.email.failed',
    entityType: 'EmailMessage',
    entityId: row.id,
    outcome: 'FAILURE',
    reason: (result.error ?? '').slice(0, 200),
    meta: { to: row.toEmail, attempts },
  });
  return { kind: dead ? 'dead' : 'failed' };
}

/**
 * Server-side attachment builder — the ONLY attachment types the system can
 * attach, generated from internal refs (never client-supplied bytes).
 */
async function buildAttachments(_orgId: string, metaJson: string | null): Promise<EmailAttachment[]> {
  if (!metaJson) return [];
  let meta: { type?: string; refId?: string; filename?: string }[] = [];
  try { const v = JSON.parse(metaJson); if (Array.isArray(v)) meta = v; } catch { return []; }
  const out: EmailAttachment[] = [];
  for (const m of meta.slice(0, 5)) {
    try {
      if (m?.type === 'SALE_RECEIPT_PDF' && typeof m.refId === 'string') {
        const { buildSaleReceiptPdf } = await import('@/lib/comms/receipt-pdf');
        const buf = await buildSaleReceiptPdf(m.refId);
        if (buf) out.push({ filename: (m.filename || `receipt-${m.refId.slice(-8)}.pdf`).slice(0, 120), content: buf, contentType: 'application/pdf' });
      }
    } catch (err: any) {
      console.error('[comms] attachment build failed:', err?.message ?? err);
    }
  }
  return out;
}

// --- terminal-state bookkeeping (Notification badge + campaign counters) ----
async function finishSms(id: string, status: string, error?: string | null, extra?: Record<string, unknown>) {
  await db.smsMessage.update({ where: { id }, data: { status, ...(error !== undefined ? { error: error ? error.slice(0, 400) : null } : {}), ...(extra ?? {}) } });
  await mirrorLinkedRow('sms', id, status, error ?? null);
}

async function finishEmail(id: string, status: string, error?: string | null, extra?: Record<string, unknown>) {
  await db.emailMessage.update({ where: { id }, data: { status, ...(error !== undefined ? { error: error ? error.slice(0, 400) : null } : {}), ...(extra ?? {}) } });
  await mirrorLinkedRow('email', id, status, error ?? null);
}

async function mirrorLinkedRow(channel: 'sms' | 'email', messageId: string, status: string, error: string | null) {
  try {
    const row = channel === 'sms'
      ? await db.smsMessage.findUnique({ where: { id: messageId }, select: { orgId: true, campaignId: true, notificationId: true } })
      : await db.emailMessage.findUnique({ where: { id: messageId }, select: { orgId: true, campaignId: true, notificationId: true } });
    if (!row) return;
    const succeeded = status === 'SENT' || status === 'DELIVERED';
    if (row.campaignId) {
      await db.campaign.update({
        where: { id: row.campaignId },
        data: {
          sentCount: succeeded ? { increment: 1 } : undefined,
          failedCount: succeeded ? undefined : { increment: 1 },
        },
      }).catch(() => undefined);
    }
    if (row.notificationId) {
      const data = channel === 'sms'
        ? { smsStatus: status, ...(error ? { smsError: error.slice(0, 400) } : {}) }
        : { emailStatus: status, ...(error ? { emailError: error.slice(0, 400) } : {}) };
      await db.notification.update({ where: { id: row.notificationId }, data }).catch(() => undefined);
    }
  } catch (err: any) {
    console.error('[comms] mirror failed:', err?.message ?? err);
  }
}

// ---------------------------------------------------------------------------
// Delivery reconciliation — the Arkesel message-report poll (the signed
// webhook is the push half; this sweep covers rows the callback missed).
// ---------------------------------------------------------------------------
export async function reconcileSmsDelivery(opts: { orgId?: string; max?: number } = {}): Promise<{ checked: number; delivered: number; failed: number }> {
  const out = { checked: 0, delivered: 0, failed: 0 };
  try {
    if (!arkeselApiKey()) return out;
    const since = new Date(Date.now() - 72 * 60 * 60 * 1000);
    const rows = await db.smsMessage.findMany({
      where: {
        status: 'SENT',
        providerRef: { not: null },
        sentAt: { gte: since },
        ...(opts.orgId ? { orgId: opts.orgId } : {}),
      },
      orderBy: { sentAt: 'asc' },
      take: Math.min(100, opts.max ?? 100),
      select: { id: true, providerRef: true, orgId: true, notificationId: true, campaignId: true, recipient: true },
    });
    if (rows.length === 0) return out;
    // One org at a time — the API key is org-scoped per deployment.
    const byOrg = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = byOrg.get(r.orgId) ?? [];
      list.push(r);
      byOrg.set(r.orgId, list);
    }
    for (const [orgId, orgRows] of byOrg) {
      try { await ensureIntegrationCredentials(orgId); } catch { /* env-only */ }
      const report = await arkeselMessageReports(orgRows.map((r) => r.providerRef!).filter(Boolean));
      if (!report.ok) continue;
      out.checked += orgRows.length;
      for (const rr of report.rows) {
        const row = orgRows.find((r) => r.providerRef === rr.id);
        if (!row) continue;
        const verdict = normalizeDeliveryStatus(rr.status);
        if (verdict === 'DELIVERED') {
          await db.smsMessage.update({ where: { id: row.id }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
          if (row.notificationId) await db.notification.update({ where: { id: row.notificationId }, data: { smsStatus: 'DELIVERED' } }).catch(() => undefined);
          out.delivered += 1;
        } else if (verdict === 'FAILED') {
          await db.smsMessage.update({
            where: { id: row.id },
            data: { status: 'FAILED', error: `Delivery report: ${rr.status ?? 'FAILED'}${rr.error ? ` (${rr.error.slice(0, 120)})` : ''}`.slice(0, 400) },
          });
          if (row.notificationId) await db.notification.update({ where: { id: row.notificationId }, data: { smsStatus: 'FAILED' } }).catch(() => undefined);
          if (row.campaignId) {
            // A late failure after SENT — move the count from sent to failed.
            await db.campaign.update({ where: { id: row.campaignId }, data: { sentCount: { decrement: 1 }, failedCount: { increment: 1 } } }).catch(() => undefined);
          }
          out.failed += 1;
        }
      }
    }
  } catch (err: any) {
    console.error('[comms] reconcile failed:', err?.message ?? err);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Admin actions on the queue (Communication → Queue)
// ---------------------------------------------------------------------------
export async function retryMessages(orgId: string, ids: { sms?: string[]; email?: string[] }): Promise<{ retried: number }> {
  const data = { status: 'QUEUED', attempts: 0, nextRetryAt: null, error: null };
  let retried = 0;
  if (ids.sms?.length) {
    const r = await db.smsMessage.updateMany({ where: { id: { in: ids.sms.slice(0, 200) }, orgId, status: { in: ['DEAD', 'FAILED', 'NOT_CONFIGURED', 'INVALID_PHONE', 'CANCELLED'] } }, data });
    retried += r.count;
  }
  if (ids.email?.length) {
    const r = await db.emailMessage.updateMany({ where: { id: { in: ids.email.slice(0, 200) }, orgId, status: { in: ['DEAD', 'FAILED', 'NOT_CONFIGURED', 'INVALID', 'CANCELLED'] } }, data });
    retried += r.count;
  }
  return { retried };
}

export async function cancelMessages(orgId: string, ids: { sms?: string[]; email?: string[] }): Promise<{ cancelled: number }> {
  const data = { status: 'CANCELLED', nextRetryAt: null };
  let cancelled = 0;
  if (ids.sms?.length) {
    const r = await db.smsMessage.updateMany({ where: { id: { in: ids.sms.slice(0, 200) }, orgId, status: { in: ['QUEUED', 'RETRYING'] } }, data });
    cancelled += r.count;
  }
  if (ids.email?.length) {
    const r = await db.emailMessage.updateMany({ where: { id: { in: ids.email.slice(0, 200) }, orgId, status: { in: ['QUEUED', 'RETRYING'] } }, data });
    cancelled += r.count;
  }
  return { cancelled };
}

/** Queue depth snapshot for the dashboard (cheap, indexed counts). */
export async function queueDepth(orgId: string) {
  const [sms, email] = await Promise.all([
    db.smsMessage.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } }),
    db.emailMessage.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } }),
  ]);
  const toMap = (rows: { status: string; _count: { _all: number } }[]) => Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  return { sms: toMap(sms as any), email: toMap(email as any) };
}
