// Repent Enterprise — wholesale invoices: receivables register with aging buckets.
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { INVOICE_STATUS } from '@/lib/types';

const DAY_MS = 24 * 3600 * 1000;

function agingBucket(status: string, dueDate: Date | null): 'current' | '1-30' | '31-60' | '60+' {
  if (status === 'PAID' || status === 'VOID' || !dueDate) return 'current';
  const days = Math.floor((Date.now() - dueDate.getTime()) / DAY_MS);
  if (days <= 0) return 'current';
  if (days <= 30) return '1-30';
  if (days <= 60) return '31-60';
  return '60+';
}

export const GET = route({ permission: 'wholesale.invoices.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);

  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const status = ctx.searchParams.get('status') ?? '';
  const customerId = ctx.searchParams.get('customerId') ?? '';
  const overdue = ctx.searchParams.get('overdue');

  if (status && !(INVOICE_STATUS as readonly string[]).includes(status)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid status filter.');
  }

  const where = {
    orgId,
    ...(status ? { status } : {}),
    ...(customerId ? { customerId } : {}),
    ...(overdue === 'true' ? { status: { in: ['UNPAID', 'PARTIALLY_PAID'] }, dueDate: { lt: new Date() } } : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: 'insensitive' } },
            { customer: { name: { contains: q, mode: 'insensitive' } } },
            { customer: { businessName: { contains: q, mode: 'insensitive' } } },
            { wholesaleOrder: { code: { contains: q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    db.invoice.findMany({
      where,
      orderBy: { issuedAt: 'desc' },
      take,
      skip,
      include: {
        customer: { select: { id: true, name: true, businessName: true, code: true } },
        wholesaleOrder: { select: { id: true, code: true, status: true, paymentStatus: true } },
      },
    }),
    db.invoice.count({ where }),
  ]);

  const items = rows.map((i) => ({
    id: i.id,
    number: i.number,
    customerName: i.customer.businessName || i.customer.name,
    customerCode: i.customer.code,
    customerId: i.customer.id,
    orderCode: i.wholesaleOrder?.code ?? null,
    orderStatus: i.wholesaleOrder?.status ?? null,
    status: i.status,
    total: i.total,
    amountPaid: i.amountPaid,
    balance: Math.max(0, i.total - i.amountPaid),
    dueDate: i.dueDate,
    issuedAt: i.issuedAt,
    agingBucket: agingBucket(i.status, i.dueDate),
    daysOverdue:
      i.status !== 'PAID' && i.status !== 'VOID' && i.dueDate
        ? Math.max(0, Math.floor((Date.now() - i.dueDate.getTime()) / DAY_MS))
        : 0,
  }));

  // Receivables summary for the current filter set.
  const totals = items.reduce(
    (acc, i) => {
      acc.totalIssued += i.total;
      acc.paid += i.amountPaid;
      acc.outstanding += i.balance;
      acc.buckets[i.agingBucket] += i.balance;
      return acc;
    },
    { totalIssued: 0, paid: 0, outstanding: 0, buckets: { current: 0, '1-30': 0, '31-60': 0, '60+': 0 } as Record<string, number> },
  );

  return { ...listResponse(items, total, page, pageSize), summary: totals };
});
