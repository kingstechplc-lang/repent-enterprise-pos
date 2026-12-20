// Repent Enterprise — dashboard: real DB-derived metrics only (no fabricated figures).
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';
import { resolveStorefront } from '@/lib/storefront';
import { Prisma } from '@prisma/client';

export const GET = route({ permission: 'dashboard.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchScope = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  // Shop (storefront) scope: forced for shop-bound staff; optional ?storefrontId=
  // lets managers/super admins monitor a single shop.
  const sf = await resolveStorefront(ctx.user, branchScope, ctx.searchParams.get('storefrontId'));
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const in30 = new Date(now.getTime() + 30 * 86400000);

  const saleWhere: Prisma.SaleWhereInput = {
    orgId,
    status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] },
    createdAt: { gte: startOfDay },
    ...(branchScope ? { branchId: branchScope } : {}),
    ...(sf ? { storefrontId: sf.id } : {}),
  };

  const [todayAgg, todayCount, methodAgg, recentSales, lowStock, expiring, openSessions, supplierBal, conflicts, pendingWholesale, activeTrips, activeTripAgg, branchTotals, storefrontTotals] = await Promise.all([
    db.sale.aggregate({ where: saleWhere, _sum: { total: true, costTotal: true } }),
    db.sale.count({ where: saleWhere }),
    db.salePayment.groupBy({
      by: ['method'],
      where: { sale: saleWhere },
      _sum: { amount: true },
    }),
    db.sale.findMany({
      where: { orgId, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED', 'RETURNED'] }, ...(branchScope ? { branchId: branchScope } : {}), ...(sf ? { storefrontId: sf.id } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { branch: { select: { name: true } }, storefront: { select: { name: true } }, user: { select: { name: true } } },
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
      where: { status: 'OPEN', ...(branchScope ? { register: { branchId: branchScope } } : {}), ...(sf ? { register: { storefrontId: sf.id } } : {}) },
      include: { register: { include: { branch: { select: { name: true } }, storefront: { select: { name: true } } } }, user: { select: { name: true } } },
    }),
    // Outstanding supplier balance: received goods value - payments
    db.$queryRaw`
      SELECT COALESCE(gr.total, 0) - COALESCE(pay.paid, 0) AS outstanding
      FROM (SELECT COALESCE(SUM(total), 0) AS total FROM "GoodsReceipt" WHERE "orgId" = ${orgId}) gr,
           (SELECT COALESCE(SUM(amount), 0) AS paid FROM "SupplierPayment" WHERE "orgId" = ${orgId}) pay`,
    db.syncConflict.count({ where: { orgId, status: 'PENDING' } }),
    db.wholesaleOrder.count({ where: { orgId, type: 'ORDER', status: { in: ['SUBMITTED', 'APPROVED', 'PICKING', 'PACKED'] } } }),
    // Outreach field operations: trips currently out + today's field revenue.
    db.outreachTrip.count({ where: { orgId, status: 'ACTIVE', ...(branchScope ? { branchId: branchScope } : {}) } }),
    db.outreachTrip.aggregate({
      where: { orgId, status: 'ACTIVE', ...(branchScope ? { branchId: branchScope } : {}) },
      _sum: { salesTotal: true },
    }),
    // Comparison: within a shop context or branch with shops, compare SHOPS;
    // otherwise fall back to the classic branch comparison.
    sf
      ? Promise.resolve([])
      : db.sale.groupBy({
          by: ['branchId'],
          where: { orgId, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] }, createdAt: { gte: startOfDay } },
          _sum: { total: true },
        }),
    sf
      ? Promise.resolve([])
      : db.sale.groupBy({
          by: ['storefrontId'],
          where: {
            orgId, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] }, createdAt: { gte: startOfDay },
            storefrontId: { not: null },
            ...(branchScope ? { branchId: branchScope } : {}),
          },
          _sum: { total: true },
        }),
  ]);

  const branchIds = branchTotals.map((b) => b.branchId);
  const branches = branchIds.length ? await db.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } }) : [];
  const branchMap = Object.fromEntries(branches.map((b) => [b.id, b.name]));
  const shopIds = storefrontTotals.map((s) => s.storefrontId).filter((id): id is string => !!id);
  const shops = shopIds.length ? await db.storefront.findMany({ where: { id: { in: shopIds } }, select: { id: true, name: true } }) : [];
  const shopMap = Object.fromEntries(shops.map((s) => [s.id, s.name]));
  const shopComparison = (storefrontTotals as any[])
    .filter((s) => s.storefrontId)
    .map((s) => ({ name: shopMap[s.storefrontId] ?? s.storefrontId, total: s._sum.total ?? 0 }))
    .sort((a, b) => b.total - a.total);

  const todayTotal = todayAgg._sum.total ?? 0;
  const avgBasket = todayCount > 0 ? Math.round(todayTotal / todayCount) : 0;

  return {
    date: startOfDay.toISOString(),
    // Present when the dashboard is scoped to one shop (drives the header title).
    storefront: sf ? { id: sf.id, name: sf.name, code: sf.code } : null,
    today: {
      salesTotal: todayTotal,
      count: todayCount,
      avgBasket,
      grossProfit: (todayAgg._sum.total ?? 0) - (todayAgg._sum.costTotal ?? 0),
    },
    byMethod: methodAgg.map((m) => ({ method: m.method, amount: m._sum.amount ?? 0 })),
    recentSales: recentSales.map((s) => ({
      id: s.id, code: s.code, total: s.total, createdAt: s.createdAt,
      branch: s.branch.name, shop: s.storefront?.name ?? null, cashier: s.user.name, channel: s.channel, status: s.status,
    })),
    lowStock: (lowStock as any[]).map((r) => ({ id: r.id, name: r.name, sku: r.sku, onHand: Number(r.onHand), reorderLevel: r.reorderLevel })),
    expiringBatches: expiring.map((b) => ({
      id: b.id, batchNumber: b.batchNumber, expiryDate: b.expiryDate, qtyRemaining: b.qtyRemaining, product: b.product.name,
    })),
    openRegisters: openSessions.map((s) => ({
      id: s.id, register: s.register.name, branch: s.register.branch.name, shop: s.register.storefront?.name ?? null, cashier: s.user.name, openedAt: s.openedAt, openingFloat: s.openingFloat,
    })),
    supplierOutstanding: Number((supplierBal as any[])[0]?.outstanding ?? 0),
    pendingSyncConflicts: conflicts,
    pendingWholesaleOrders: pendingWholesale,
    outreach: {
      activeTrips: activeTrips,
      activeRevenue: activeTripAgg._sum.salesTotal ?? 0,
    },
    branchComparison: (branchTotals as any[]).map((b) => ({ branch: branchMap[b.branchId] ?? b.branchId, total: b._sum.total ?? 0 })),
    shopComparison,
  };
});
