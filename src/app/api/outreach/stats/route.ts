// Repent Enterprise — outreach program KPIs for the module header: trips in
// the field, month performance, cash riding in vans and running costs.
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';

// GET /api/outreach/stats?branchId=
export const GET = route({ permission: 'outreach.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchScope = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const tripWhere: Prisma.OutreachTripWhereInput = {
    orgId,
    ...(branchScope ? { branchId: branchScope } : {}),
  };
  const monthSaleWhere: Prisma.SaleWhereInput = {
    orgId,
    channel: 'OUTREACH',
    status: 'COMPLETED',
    createdAt: { gte: monthStart },
    ...(branchScope ? { branchId: branchScope } : {}),
  };

  const [activeAgg, plannedCount, monthSales, monthUnits, monthExpenses] = await Promise.all([
    // Cash physically riding in vans right now: float handed out + takings.
    db.outreachTrip.aggregate({
      _count: { _all: true },
      _sum: { salesTotal: true, cashFloat: true, cashCollected: true },
      where: { ...tripWhere, status: 'ACTIVE' },
    }),
    db.outreachTrip.count({ where: { ...tripWhere, status: 'PLANNED' } }),
    db.sale.aggregate({
      _sum: { total: true },
      _count: { _all: true },
      where: monthSaleWhere,
    }),
    db.saleLine.aggregate({
      _sum: { qty: true },
      where: { sale: monthSaleWhere },
    }),
    db.outreachExpense.aggregate({
      _sum: { amount: true },
      where: {
        orgId,
        createdAt: { gte: monthStart },
        ...(branchScope ? { trip: { branchId: branchScope } } : {}),
      },
    }),
  ]);

  return {
    activeTrips: activeAgg._count._all,
    activeRevenue: activeAgg._sum.salesTotal ?? 0,
    plannedTrips: plannedCount,
    cashInField: (activeAgg._sum.cashFloat ?? 0) + (activeAgg._sum.cashCollected ?? 0),
    monthRevenue: monthSales._sum.total ?? 0,
    monthSalesCount: monthSales._count._all,
    monthUnits: monthUnits._sum.qty ?? 0,
    monthExpenses: monthExpenses._sum.amount ?? 0,
    monthStart: monthStart.toISOString(),
  };
});
