// Repent Enterprise — Purchase Credits accounts list (Task 61).
// Developed and Powered by KINGSTECH PLC.
//
// The Purchase Credits page's account table: every customer with an
// admin-approved credit account (creditLimit > 0) OR money still owed on open
// invoices — retail POS credit and wholesale buyers side by side, because they
// share ONE receivable subledger (the Invoice table, one INV- series). Each
// row carries the full credit picture: limit, outstanding, available, overdue,
// open invoice count and the last repayment date.
import { route, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { OPEN_INVOICE_STATUSES } from '@/lib/credit';
import type { Prisma } from '@prisma/client';

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);
  const q = ctx.searchParams.get('q')?.trim() ?? '';

  const nameFilter: Prisma.CustomerWhereInput = q
    ? {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q, mode: 'insensitive' } },
          { code: { contains: q, mode: 'insensitive' } },
          { businessName: { contains: q, mode: 'insensitive' } },
        ],
      }
    : {};

  const where: Prisma.CustomerWhereInput = {
    orgId,
    isActive: true,
    AND: [
      {
        OR: [
          { creditLimit: { gt: 0 } },
          { invoices: { some: { status: { in: OPEN_INVOICE_STATUSES as unknown as string[] } } } },
        ],
      },
      nameFilter,
    ],
  };

  const [customers, total] = await Promise.all([
    db.customer.findMany({
      where,
      orderBy: { name: 'asc' },
      skip,
      take,
      select: {
        id: true, code: true, name: true, phone: true, type: true, businessName: true,
        creditLimit: true, creditTermsDays: true,
      },
    }),
    db.customer.count({ where }),
  ]);

  const ids = customers.map((c) => c.id);
  const now = new Date();
  const [openInv, lastPays] = await Promise.all([
    ids.length
      ? db.invoice.findMany({
          where: { orgId, customerId: { in: ids }, status: { in: OPEN_INVOICE_STATUSES as unknown as string[] } },
          select: { id: true, customerId: true, total: true, amountPaid: true, dueDate: true },
        })
      : Promise.resolve([] as { id: string; customerId: string; total: number; amountPaid: number; dueDate: Date | null }[]),
    ids.length
      ? db.customerPayment.groupBy({
          by: ['customerId'],
          where: { orgId, customerId: { in: ids } },
          _max: { receivedAt: true },
        })
      : Promise.resolve([] as { customerId: string; _max: { receivedAt: Date | null } }[]),
  ]);

  const byCustomer = new Map<string, { outstanding: number; overdue: number; openCount: number }>();
  for (const inv of openInv) {
    const owed = inv.total - inv.amountPaid;
    const row = byCustomer.get(inv.customerId) ?? { outstanding: 0, overdue: 0, openCount: 0 };
    row.outstanding += owed;
    if (inv.dueDate && inv.dueDate < now) row.overdue += owed;
    row.openCount += 1;
    byCustomer.set(inv.customerId, row);
  }
  const lastPayBy = new Map(lastPays.map((p) => [p.customerId, p._max.receivedAt]));

  const items = customers.map((c) => {
    const s = byCustomer.get(c.id) ?? { outstanding: 0, overdue: 0, openCount: 0 };
    return {
      ...c,
      outstanding: s.outstanding,
      overdue: s.overdue,
      openInvoiceCount: s.openCount,
      available: Math.max(0, c.creditLimit - s.outstanding),
      lastPaymentAt: lastPayBy.get(c.id) ?? null,
    };
  });

  return listResponse(items, total, page, pageSize);
});
