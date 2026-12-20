// Repent Enterprise — sales history: paginated list with filters, branch + shop
// (storefront) scoping. Shop-bound staff only ever see their own shop's sales.
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { resolveStorefront } from '@/lib/storefront';
import { SALE_STATUS } from '@/lib/types';
import { Prisma } from '@prisma/client';

function parseDate(v: string | null, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

export const GET = route({ permission: 'sales.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp);

  const q = sp.get('q')?.trim() ?? '';
  const status = sp.get('status')?.trim() ?? '';
  const channel = sp.get('channel')?.trim() ?? '';
  const cashierId = sp.get('cashierId')?.trim() ?? '';
  const from = parseDate(sp.get('dateFrom'));
  const to = parseDate(sp.get('dateTo'), true);
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId')?.trim() || null);
  // Shop scope: forced for shop-bound staff; optional ?storefrontId= for managers.
  const sf = await resolveStorefront(ctx.user, branchScope, sp.get('storefrontId')?.trim() || null);

  const where: Prisma.SaleWhereInput = {
    orgId,
    ...(branchScope ? { branchId: branchScope } : {}),
    ...(sf ? { storefrontId: sf.id } : {}),
    ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { customer: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
    ...(status && SALE_STATUS.includes(status as (typeof SALE_STATUS)[number]) ? { status } : {}),
    ...(channel === 'RETAIL' || channel === 'WHOLESALE' ? { channel } : {}),
    ...(cashierId ? { userId: cashierId } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  const [total, sales, totals] = await Promise.all([
    db.sale.count({ where }),
    db.sale.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true, code: true, createdAt: true, channel: true, status: true, total: true,
        branch: { select: { id: true, name: true } },
        storefront: { select: { id: true, name: true } },
        user: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true } },
        payments: { select: { method: true, amount: true } },
        lines: { select: { qty: true } },
      },
    }),
    db.sale.aggregate({
      where: {
        ...where,
        // Revenue total excludes unpaid pending / voided sales unless the user
        // explicitly filtered to one of those statuses.
        ...(where.status ? {} : { status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] } }),
      },
      _sum: { total: true },
    }),
  ]);

  const items = sales.map((s) => ({
    id: s.id,
    code: s.code,
    createdAt: s.createdAt,
    branchId: s.branch.id,
    branchName: s.branch.name,
    storefrontId: s.storefront?.id ?? null,
    storefrontName: s.storefront?.name ?? null,
    cashierId: s.user.id,
    cashierName: s.user.name,
    customerId: s.customer?.id ?? null,
    customerName: s.customer?.name ?? null,
    channel: s.channel,
    status: s.status,
    total: s.total,
    paymentSummary: [...new Set(s.payments.map((p) => p.method))].join('+') || '—',
    itemCount: s.lines.reduce((sum, l) => sum + l.qty, 0),
  }));

  return {
    ...listResponse(items, total, page, pageSize),
    filteredTotal: totals._sum.total ?? 0,
  };
});
