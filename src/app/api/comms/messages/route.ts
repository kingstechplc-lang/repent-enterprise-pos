// Repent Enterprise — unified SMS/email delivery history (Task 81): one
// searchable, filterable table per channel (?channel=sms|email — the two
// tabs in Communication) with full refs (sale/order/payment/campaign/
// customer/branch) and honest statuses. Developed and Powered by KINGSTECH PLC.
import { route, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { MESSAGE_STATUSES, COMMS_CATEGORIES } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';

export const GET = route({ permission: 'communication.view_history' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 25);

  const channel = sp.get('channel') === 'email' ? 'email' : 'sms';
  const status = sp.get('status')?.trim() ?? '';
  const category = sp.get('category')?.trim() ?? '';
  const branchId = sp.get('branchId')?.trim() ?? '';
  const q = sp.get('q')?.trim() ?? '';
  const from = sp.get('from')?.trim() ?? '';
  const to = sp.get('to')?.trim() ?? '';
  const since = from ? new Date(`${from}T00:00:00.000Z`) : null;
  const until = to ? new Date(`${to}T23:59:59.999Z`) : null;

  const baseWhere = {
    orgId,
    ...(status && MESSAGE_STATUSES.includes(status as any) ? { status } : {}),
    ...(category && COMMS_CATEGORIES.includes(category as any) ? { category } : {}),
    ...(branchId ? { branchId } : {}),
    ...(since || until ? { createdAt: { ...(since ? { gte: since } : {}), ...(until ? { lte: until } : {}) } } : {}),
  };

  if (channel === 'sms') {
    const where = {
      ...baseWhere,
      ...(q
        ? {
            OR: [
              { recipient: { contains: q, mode: 'insensitive' as const } },
              { recipientName: { contains: q, mode: 'insensitive' as const } },
              { message: { contains: q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db.smsMessage.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
        select: {
          id: true, category: true, recipient: true, recipientName: true, message: true,
          status: true, error: true, attempts: true, segments: true, senderId: true,
          providerRef: true, createdAt: true, lastAttemptAt: true, sentAt: true, deliveredAt: true,
          nextRetryAt: true, scheduledAt: true, branchId: true, saleId: true, orderId: true,
          paymentId: true, campaignId: true, customerId: true, shopCustomerId: true,
        },
      }),
      db.smsMessage.count({ where }),
    ]);
    return listResponse(rows.map((r) => ({ channel: 'SMS' as const, ...r })), total, page, pageSize);
  }

  const where = {
    ...baseWhere,
    ...(q
      ? {
          OR: [
            { toEmail: { contains: q, mode: 'insensitive' as const } },
            { toName: { contains: q, mode: 'insensitive' as const } },
            { subject: { contains: q, mode: 'insensitive' as const } },
            { bodyText: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    db.emailMessage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      select: {
        id: true, category: true, toEmail: true, toName: true, subject: true, bodyText: true,
        status: true, error: true, attempts: true, providerRef: true, createdAt: true,
        lastAttemptAt: true, sentAt: true, deliveredAt: true, nextRetryAt: true, scheduledAt: true,
        branchId: true, saleId: true, orderId: true, paymentId: true, campaignId: true,
        customerId: true, shopCustomerId: true, attachments: true,
      },
    }),
    db.emailMessage.count({ where }),
  ]);
  return listResponse(
    rows.map((r) => {
      const { attachments, ...rest } = r;
      let attachmentNames: string[] = [];
      try {
        const parsed = attachments ? JSON.parse(attachments) : [];
        if (Array.isArray(parsed)) attachmentNames = parsed.map((a) => String((a as any)?.filename ?? 'attachment')).slice(0, 5);
      } catch { attachmentNames = []; }
      return { channel: 'EMAIL' as const, ...rest, attachmentNames };
    }),
    total,
    page,
    pageSize,
  );
});
