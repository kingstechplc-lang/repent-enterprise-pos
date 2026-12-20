// Repent Enterprise — online-shop analytics (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// The roadmap's "analytics/reports extension": a read-only, server-computed
// overview of the online-shop channel for the admin Overview tab. Same money
// discipline as everywhere else — every figure derives from shopOrderTotal()
// (items + snapshotted delivery fee − snapshotted coupon discount), all
// integer pesewas, no client math, no mock numbers.
//
// HONEST DEFINITIONS (the labels in the UI say exactly this):
//   - "Placed revenue" = payable totals of orders PLACED in the window,
//     excluding cancelled ones (it measures demand, not money in the till).
//   - "Completed revenue" = payable totals of orders COMPLETED in the window
//     (COD settled at handover / online payment verified) — money that landed.
import { db } from '@/lib/db';
import { shopOrderTotal } from '@/lib/ecommerce/payments';

const TOTAL_SELECT = { itemsTotal: true, deliveryFee: true, discountAmount: true, promotionDiscount: true, status: true } as const;

export type EcommerceAnalytics = {
  totals: {
    orders: number;
    byStatus: Record<string, number>;
    byFulfilment: { PICKUP: number; DELIVERY: number };
  };
  last30: {
    placed: number;
    placedRevenue: number;
    completed: number;
    completedRevenue: number;
    avgOrder: number | null;
  };
  topProducts: { name: string; quantity: number; revenue: number }[];
  coupons: { code: string; redemptions: number; discountTotal: number }[];
};

const WINDOW_DAYS = 30;

export async function ecommerceAnalytics(orgId: string): Promise<EcommerceAnalytics> {
  const cutoff = new Date(Date.now() - WINDOW_DAYS * 24 * 3600_000);

  const [byStatusRows, byFulfilmentRows, placedRows, completedRows, topProductRows, couponRows] = await Promise.all([
    db.shopOrder.groupBy({ by: ['status'], where: { orgId }, _count: { _all: true } }),
    db.shopOrder.groupBy({ by: ['fulfilment'], where: { orgId }, _count: { _all: true } }),
    db.shopOrder.findMany({
      where: { orgId, createdAt: { gte: cutoff } },
      select: TOTAL_SELECT,
      take: 2000,
    }),
    db.shopOrder.findMany({
      where: { orgId, status: 'COMPLETED', updatedAt: { gte: cutoff } },
      select: TOTAL_SELECT,
      take: 2000,
    }),
    db.shopOrderItem.groupBy({
      by: ['productId'],
      where: { order: { orgId, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 10,
    }),
    db.shopCouponRedemption.groupBy({
      by: ['couponId'],
      where: { orgId },
      _count: { _all: true },
      _sum: { discount: true },
      orderBy: { _count: { couponId: 'desc' } },
      take: 10,
    }),
  ]);

  const byStatus: Record<string, number> = {};
  let orders = 0;
  for (const r of byStatusRows) {
    byStatus[r.status] = r._count._all;
    orders += r._count._all;
  }
  const byFulfilment = { PICKUP: 0, DELIVERY: 0 };
  for (const r of byFulfilmentRows) {
    if (r.fulfilment === 'PICKUP' || r.fulfilment === 'DELIVERY') byFulfilment[r.fulfilment] = r._count._all;
  }

  const placedRevenue = placedRows
    .filter((o) => o.status !== 'CANCELLED')
    .reduce((n, o) => n + shopOrderTotal(o), 0);
  const completedRevenue = completedRows.reduce((n, o) => n + shopOrderTotal(o), 0);

  // Product names: one snapshot name per product (distinct on productId).
  const productIds = topProductRows.map((r) => r.productId).filter((id): id is string => id !== null);
  const nameRows = productIds.length
    ? await db.shopOrderItem.findMany({
        where: { productId: { in: productIds } },
        distinct: ['productId'],
        select: { productId: true, name: true },
      })
    : [];
  const names = new Map(nameRows.map((n) => [n.productId!, n.name]));

  const couponIds = couponRows.map((r) => r.couponId);
  const couponNames = couponIds.length
    ? await db.shopCoupon.findMany({ where: { id: { in: couponIds } }, select: { id: true, code: true } })
    : [];
  const couponCodeById = new Map(couponNames.map((c) => [c.id, c.code]));

  return {
    totals: { orders, byStatus, byFulfilment },
    last30: {
      placed: placedRows.length,
      placedRevenue,
      completed: completedRows.length,
      completedRevenue,
      avgOrder: completedRows.length > 0 ? Math.round(completedRevenue / completedRows.length) : null,
    },
    topProducts: topProductRows
      .filter((r) => r.productId !== null)
      .map((r) => ({
        name: names.get(r.productId ?? '') ?? 'Product',
        quantity: r._sum.quantity ?? 0,
        revenue: r._sum.lineTotal ?? 0,
      })),
    coupons: couponRows.map((r) => ({
      code: couponCodeById.get(r.couponId) ?? '(deleted coupon)',
      redemptions: r._count._all,
      discountTotal: r._sum.discount ?? 0,
    })),
  };
}
