// Repent Enterprise — POS customer search (lightweight, for checkout attachment).
// Developed and Powered by KINGSTECH PLC.
//
// Task 61: each result now carries the customer's PURCHASE-CREDIT picture
// (admin-approved limit, what they already owe across open invoices, and the
// agreed terms) so the till can offer the CREDIT payment method honestly:
// available = limit − outstanding. The limit itself is admin-only to change
// (Purchase Credits — wholesale.credit.manage); the till only reads it.
import { route, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';
import { OPEN_INVOICE_STATUSES } from '@/lib/credit';

export const GET = route({ permission: 'pos.access' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const q = (ctx.searchParams.get('q') ?? '').trim();
  if (q.length < 2) return { items: [] };
  const customers = await db.customer.findMany({
    where: {
      orgId,
      isActive: true,
      OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }],
    },
    select: {
      id: true, name: true, phone: true, code: true, type: true,
      creditLimit: true, creditTermsDays: true,
      loyaltyAccount: { select: { pointsBalance: true } },
    },
    take: 8,
    orderBy: { name: 'asc' },
  });

  // The owed side of each hit's credit account (open invoices only). 8 rows
  // max per search — one small aggregate, never a scan.
  const ids = customers.map((c) => c.id);
  const owed = ids.length
    ? await db.invoice.groupBy({
        by: ['customerId'],
        where: { orgId, customerId: { in: ids }, status: { in: OPEN_INVOICE_STATUSES as unknown as string[] } },
        _sum: { amountPaid: true, total: true },
      })
    : [];
  const owedBy = new Map(owed.map((o) => [o.customerId, Math.max(0, (o._sum.total ?? 0) - (o._sum.amountPaid ?? 0))]));

  return {
    items: customers.map((c) => ({
      id: c.id, name: c.name, phone: c.phone, code: c.code,
      loyaltyPoints: c.loyaltyAccount?.pointsBalance ?? 0,
      credit: {
        limit: c.creditLimit,
        termsDays: c.creditTermsDays,
        outstanding: owedBy.get(c.id) ?? 0,
        available: Math.max(0, c.creditLimit - (owedBy.get(c.id) ?? 0)),
      },
    })),
  };
});
