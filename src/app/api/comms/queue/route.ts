// Repent Enterprise — the comms queue console (Task 81): pending/retry/dead
// views per channel + admin actions (Retry / Cancel), all permission-gated.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, pagination, listResponse, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { retryMessages, cancelMessages, processCommsQueue } from '@/lib/comms/engine';

export const dynamic = 'force-dynamic';

const ACTIVE_STATUSES = ['QUEUED', 'RETRYING', 'SENDING', 'DEAD', 'FAILED', 'NOT_CONFIGURED', 'INVALID_PHONE', 'CANCELLED'];

/** GET ?channel=sms|email — the actionable queue: scheduled, waiting, retrying, dead. */
export const GET = route({ permission: 'communication.view_history' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 25);
  const channel = sp.get('channel') === 'email' ? 'email' : 'sms';
  const status = sp.get('status')?.trim() ?? '';
  const where = {
    orgId,
    ...(status && ACTIVE_STATUSES.includes(status) ? { status } : { status: { in: ACTIVE_STATUSES } }),
  };

  if (channel === 'sms') {
    const [rows, total, counts] = await Promise.all([
      db.smsMessage.findMany({
        where, orderBy: [{ priority: 'desc' }, { nextRetryAt: 'asc' }, { createdAt: 'asc' }],
        take, skip,
        select: { id: true, category: true, recipient: true, recipientName: true, message: true, status: true, error: true, attempts: true, priority: true, segments: true, scheduledAt: true, nextRetryAt: true, lastAttemptAt: true, createdAt: true, campaignId: true, saleId: true, orderId: true, paymentId: true, customerId: true },
      }),
      db.smsMessage.count({ where }),
      db.smsMessage.groupBy({ by: ['status'], where: { orgId, status: { in: ACTIVE_STATUSES } }, _count: { _all: true } }),
    ]);
    return { ...listResponse(rows.map((r) => ({ channel: 'SMS' as const, ...r })), total, page, pageSize), counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
  }

  const [rows, total, counts] = await Promise.all([
    db.emailMessage.findMany({
      where, orderBy: [{ priority: 'desc' }, { nextRetryAt: 'asc' }, { createdAt: 'asc' }],
      take, skip,
      select: { id: true, category: true, toEmail: true, toName: true, subject: true, status: true, error: true, attempts: true, priority: true, scheduledAt: true, nextRetryAt: true, lastAttemptAt: true, createdAt: true, campaignId: true, saleId: true, orderId: true, paymentId: true, customerId: true },
    }),
    db.emailMessage.count({ where }),
    db.emailMessage.groupBy({ by: ['status'], where: { orgId, status: { in: ACTIVE_STATUSES } }, _count: { _all: true } }),
  ]);
  return { ...listResponse(rows.map((r) => ({ channel: 'EMAIL' as const, ...r })), total, page, pageSize), counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
});

// ---- POST: admin actions (communication.configure) -------------------------
const actionSchema = z.object({
  action: z.enum(['retry', 'cancel', 'process']),
  sms: z.array(z.string()).max(200).optional(),
  email: z.array(z.string()).max(200).optional(),
});

export const POST = route({ permission: 'communication.configure' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(actionSchema, ctx.body);

  if (input.action === 'process') {
    // Manual "Run the queue now" — bounded, same engine as the heartbeats.
    const summary = await processCommsQueue({ orgId, max: 25 });
    await audit({ orgId, userId: ctx.user.id, action: 'comms.queue.processed', entityType: 'CommsQueue', meta: summary as Record<string, unknown> });
    return { ...summary };
  }

  if (!input.sms?.length && !input.email?.length) {
    return { [input.action === 'retry' ? 'retried' : 'cancelled']: 0 };
  }

  const result = input.action === 'retry'
    ? await retryMessages(orgId, { sms: input.sms, email: input.email })
    : await cancelMessages(orgId, { sms: input.sms, email: input.email });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: input.action === 'retry' ? 'comms.message.retried' : 'comms.message.cancelled',
    entityType: 'CommsQueue',
    outcome: 'SUCCESS',
    meta: { sms: input.sms?.length ?? 0, email: input.email?.length ?? 0, ...result },
  });
  return result;
});
