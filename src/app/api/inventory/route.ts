// Repent Enterprise — stock balances (per location, or grouped by product with
// valuation). All money is integer minor units. Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const q = sp.get('q')?.trim() || null;
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId'));
  const warehouseId = sp.get('warehouseId');
  const locationId = sp.get('locationId');
  const lowStock = sp.get('lowStock') === 'true';
  const includeInactive = sp.get('includeInactive') === 'true';
  const groupByProduct = sp.get('groupBy') === 'product';
  const { page, pageSize, take, skip } = pagination(sp);

  // Location scope: branch-restricted users only ever see their own branch's
  // locations; org-wide users may narrow with the branchId filter.
  const locationScope: Prisma.StockLocationWhereInput = {
    orgId,
    ...(branchScope ? { branchId: branchScope } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(locationId ? { id: locationId } : {}),
  };

  // Low-stock set: ORG-WIDE on-hand total <= product.reorderLevel.
  let lowStockIds: string[] | null = null;
  if (lowStock) {
    const [products, totals] = await Promise.all([
      db.product.findMany({
        where: { orgId, ...(includeInactive ? {} : { isActive: true }), trackStock: true, reorderLevel: { gt: 0 } },
        select: { id: true, reorderLevel: true },
      }),
      db.inventoryBalance.groupBy({ by: ['productId'], _sum: { quantity: true } }),
    ]);
    const onHand = new Map(totals.map((t) => [t.productId, t._sum.quantity ?? 0]));
    lowStockIds = products.filter((p) => (onHand.get(p.id) ?? 0) <= p.reorderLevel).map((p) => p.id);
  }

  const balanceWhere: Prisma.InventoryBalanceWhereInput = {
    product: {
      orgId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }] } : {}),
      ...(lowStockIds ? { id: { in: lowStockIds } } : {}),
    },
    location: locationScope,
  };

  // Locations with stock records in the current branch/warehouse scope (for the
  // filter dropdown; independent of search/low-stock so the control is stable).
  const [locGroups, total] = await Promise.all([
    db.inventoryBalance.groupBy({ by: ['locationId'], where: { location: locationScope } }),
    db.inventoryBalance.count({ where: balanceWhere }),
  ]);
  const locations = locGroups.length
    ? await db.stockLocation.findMany({
        where: { id: { in: locGroups.map((g) => g.locationId) } },
        select: {
          id: true, code: true, name: true, branchId: true,
          branch: { select: { name: true } },
          warehouse: { select: { name: true } },
        },
        orderBy: { name: 'asc' },
      })
    : [];
  const locationItems = locations.map((l) => ({
    id: l.id, code: l.code, name: l.name, branchId: l.branchId,
    branchName: l.branch?.name ?? null, warehouseName: l.warehouse?.name ?? null,
  }));

  if (groupByProduct) {
    // Group balances by product (within scope): totalOnHand + stock value at cost.
    const groups = await db.inventoryBalance.groupBy({
      by: ['productId'],
      where: balanceWhere,
      _sum: { quantity: true },
    });
    const products = groups.length
      ? await db.product.findMany({
          where: { id: { in: groups.map((g) => g.productId) } },
          select: { id: true, name: true, sku: true, unit: true, reorderLevel: true, retailPrice: true, costPrice: true, isActive: true },
        })
      : [];
    const productMap = new Map(products.map((p) => [p.id, p]));
    const grouped = groups
      .map((g) => {
        const p = productMap.get(g.productId);
        const onHand = g._sum.quantity ?? 0;
        return p
          ? { product: p, totalOnHand: onHand, totalValue: onHand * p.costPrice }
          : null;
      })
      .filter((x): x is { product: (typeof products)[number]; totalOnHand: number; totalValue: number } => x !== null);
    grouped.sort((a, b) => b.totalValue - a.totalValue || a.product.name.localeCompare(b.product.name));

    const items = grouped.slice(skip, skip + take).map((g) => ({
      id: g.product.id,
      product: g.product,
      totalOnHand: g.totalOnHand,
      totalValue: g.totalValue,
    }));

    return {
      ...listResponse(items, grouped.length, page, pageSize),
      locations: locationItems,
      valuation: {
        productCount: grouped.length,
        totalOnHand: grouped.reduce((s, g) => s + g.totalOnHand, 0),
        totalValue: grouped.reduce((s, g) => s + g.totalValue, 0),
      },
    };
  }

  const rows = await db.inventoryBalance.findMany({
    where: balanceWhere,
    orderBy: [{ product: { name: 'asc' } }, { location: { name: 'asc' } }],
    skip,
    take,
    include: {
      product: { select: { id: true, name: true, sku: true, unit: true, reorderLevel: true, retailPrice: true, costPrice: true, trackBatches: true, isActive: true } },
      location: { select: { id: true, code: true, name: true, branch: { select: { name: true } }, warehouse: { select: { name: true } } } },
    },
  });

  // Org-wide on-hand per product for the page (drives OUT / LOW / OK status).
  const pageProductIds = [...new Set(rows.map((r) => r.productId))];
  const orgTotals = pageProductIds.length
    ? await db.inventoryBalance.groupBy({ by: ['productId'], where: { productId: { in: pageProductIds } }, _sum: { quantity: true } })
    : [];
  const orgOnHand = new Map(orgTotals.map((t) => [t.productId, t._sum.quantity ?? 0]));

  const items = rows.map((r) => ({
    id: r.id,
    product: r.product,
    location: {
      id: r.location.id, code: r.location.code, name: r.location.name,
      branchName: r.location.branch?.name ?? null,
      warehouseName: r.location.warehouse?.name ?? null,
    },
    quantity: r.quantity,
    reserved: r.reserved,
    available: r.quantity - r.reserved,
    orgOnHand: orgOnHand.get(r.productId) ?? 0,
  }));

  return { ...listResponse(items, total, page, pageSize), locations: locationItems };
});
