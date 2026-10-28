// Repent Enterprise — dashboard: real DB-derived metrics only (no fabricated figures).
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';

export const GET = route({ permission: 'dashboard.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchScope = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const in30 = new Date(now.getTime() + 30 * 86400000);

  const saleWhere: Prisma.SaleWhereInput = {
    orgId,
    status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] },
    createdAt: { gte: startOfDay },
    ...(branchScope ? { branchId: branchScope } : {}),
  };

  const [todayAgg, todayCount, methodAgg, recentSales, lowStock, expiring, openSessions, supplierBal, conflicts, pendingWholesale, branchTotals] = await Promise.all([
    db.sale.aggregate({ where: saleWhere, _sum: { total: true, costTotal: true } }),
    db.sale.count({ where: saleWhere }),
    db.salePayment.groupBy({
      by: ['method'],
      where: { sale: saleWhere },
      _sum: { amount: true },
    }),
    db.sale.findMany({
      where: { orgId, ...(branchScope ? { branchId: branchScope } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { branch: { select: { name: true } }, user: { select: { name: true } } },
    }),
    // Low stock: total on-hand below product reorder level
    db.$queryRaw`
      SELECT p.id, p.name, p.sku, p."reorderLevel", COALESCE((SELECT SUM(b.quantity) FROM "InventoryBalance" b WHERE b."productId" = p.id), 0) AS "onHand"
      FROM "Product" p
      WHERE p."orgId" = ${orgId} AND p."isActive" = TRUE AND p."trackStock" = TRUE AND p."reorderLevel" > 0
      AND COALESCE((SELECT SUM(b.quantity) FROM "InventoryBalance" b WHERE b."productId" = p.id), 0) <= p."reorderLevel"
      ORDER BY "onHand" ASC LIMIT 10`,
    db.stockBatch.findMany({
      where: { status: 'ACTIVE', qtyRemaining: { gt: 0 }, expiryDate: { lte: in30 }, product: { orgId } },
      orderBy: { expiryDate: 'asc' },
      take: 10,
      include: { product: { select: { name: true, sku: true } } },
    }),
    db.registerSession.findMany({
      where: { status: 'OPEN', ...(branchScope ? { register: { branchId: branchScope } } : {}) },
      include: { register: { include: { branch: { select: { name: true } } } }, user: { select: { name: true } } },
    }),
    // Outstanding supplier balance: received goods value - payments
    db.$queryRaw`
      SELECT COALESCE(gr.total, 0) - COALESCE(pay.paid, 0) AS outstanding
      FROM (SELECT COALESCE(SUM(total), 0) AS total FROM "GoodsReceipt" WHERE "orgId" = ${orgId}) gr,
           (SELECT COALESCE(SUM(amount), 0) AS paid FROM "SupplierPayment" WHERE "orgId" = ${orgId}) pay`,
    db.syncConflict.count({ where: { orgId, status: 'PENDING' } }),
    db.wholesaleOrder.count({ where: { orgId, type: 'ORDER', status: { in: ['SUBMITTED', 'APPROVED', 'PICKING', 'PACKED'] } } }),
    branchScope
      ? Promise.resolve([])
      : db.sale.groupBy({
          by: ['branchId'],
          where: { orgId, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] }, createdAt: { gte: startOfDay } },
          _sum: { total: true },
        }),
  ]);

  const branchIds = branchTotals.map((b) => b.branchId);
  const branches = branchIds.length ? await db.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : [];
  const branchMap = Object.fromEntries(branches.map((b) => [b.id, b.name]));

  const todayTotal = todayAgg._sum.total ?? 0;
  const avgBasket = todayCount > 0 ? Math.round(todayTotal / todayCount) : 0;

  return {
    date: startOfDay.toISOString(),
    today: {
      salesTotal: todayTotal,
      count: todayCount,
      avgBasket,
      grossProfit: (todayAgg._sum.total ?? 0) - (todayAgg._sum.costTotal ?? 0),
    },
    byMethod: methodAgg.map((m) => ({ method: m.method, amount: m._sum.amount ?? 0 })),
    recentSales: recentSales.map((s) => ({
      id: s.id, code: s.code, total: s.total, createdAt: s.createdAt,
      branch: s.branch.name, cashier: s.user.name, channel: s.channel, status: s.status,
    })),
    lowStock: (lowStock as any[]).map((r) => ({ id: r.id, name: r.name, sku: r.sku, onHand: Number(r.onHand), reorderLevel: r.reorderLevel })),
    expiringBatches: expiring.map((b) => ({
      id: b.id, batchNumber: b.batchNumber, expiryDate: b.expiryDate, qtyRemaining: b.qtyRemaining, product: b.product.name,
    })),
    openRegisters: openSessions.map((s) => ({
      id: s.id, register: s.register.name, branch: s.register.branch.name, cashier: s.user.name, openedAt: s.openedAt, openingFloat: s.openingFloat,
    })),
    supplierOutstanding: Number((supplierBal as any[])[0]?.outstanding ?? 0),
    pendingSyncConflicts: conflicts,
    pendingWholesaleOrders: pendingWholesale,
    branchComparison: (branchTotals as any[]).map((b) => ({ branch: branchMap[b.branchId] ?? b.branchId, total: b._sum.total ?? 0 })),
  };
});
