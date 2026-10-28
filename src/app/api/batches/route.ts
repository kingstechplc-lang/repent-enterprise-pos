// Repent Enterprise — batch & expiry management list. Auto-marks expired batches
// before querying. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { refreshBatchStatuses } from '@/lib/inventory';
import { BATCH_STATUS } from '@/lib/types';
import { Prisma } from '@prisma/client';

const querySchema = z.object({
  status: z.enum(BATCH_STATUS).optional(),
  productId: z.string().min(1).optional(),
  locationId: z.string().min(1).optional(),
});

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  // Auto-mark expired batches so they can no longer be sold.
  try {
    await refreshBatchStatuses(db);
  } catch (e) {
    console.error('[batches] refreshBatchStatuses failed:', e);
  }

  const sp = ctx.searchParams;
  const input = validate(querySchema, {
    status: sp.get('status') ?? undefined,
    productId: sp.get('productId') ?? undefined,
    locationId: sp.get('locationId') ?? undefined,
  });
  const q = sp.get('q')?.trim() || null;
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId'));
  const expiringSoon = sp.get('expiring') === 'soon';
  const expired = sp.get('expired') === 'true';
  const { page, pageSize, take, skip } = pagination(sp);

  const now = new Date();
  const in30 = new Date(now.getTime() + 30 * 86400000);

  // Scope conditions (shared by list + summary): org, branch, location, product, search.
  const scope: Prisma.StockBatchWhereInput[] = [
    { product: { orgId } },
    { location: { orgId, ...(branchScope ? { branchId: branchScope } : {}), ...(input.locationId ? { id: input.locationId } : {}) } },
    { qtyRemaining: { gt: 0 } },
    ...(input.productId ? [{ productId: input.productId }] : []),
    ...(q
      ? [{
          OR: [
            { batchNumber: { contains: q, mode: 'insensitive' } },
            { product: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }] } },
          ],
        }]
      : []),
  ];

  // Tab filters.
  const tab: Prisma.StockBatchWhereInput[] = [];
  if (input.status) tab.push({ status: input.status });
  if (expiringSoon) tab.push({ status: 'ACTIVE', expiryDate: { gte: now, lte: in30 } });
  if (expired) tab.push({ OR: [{ status: 'EXPIRED' }, { expiryDate: { lt: now } }] });

  const where: Prisma.StockBatchWhereInput = { AND: [...scope, ...tab] };

  const [total, rows, active, expiring, expiredCount, quarantined] = await Promise.all([
    db.stockBatch.count({ where }),
    db.stockBatch.findMany({
      where,
      orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
      skip,
      take,
      include: {
        product: { select: { id: true, name: true, sku: true, unit: true, costPrice: true } },
        location: { select: { id: true, name: true, code: true, branch: { select: { name: true } }, warehouse: { select: { name: true } } } },
      },
    }),
    db.stockBatch.count({ where: { AND: [...scope, { status: 'ACTIVE' }] } }),
    db.stockBatch.count({ where: { AND: [...scope, { status: 'ACTIVE', expiryDate: { gte: now, lte: in30 } }] } }),
    db.stockBatch.count({ where: { AND: [...scope, { OR: [{ status: 'EXPIRED' }, { expiryDate: { lt: now } }] }] } }),
    db.stockBatch.count({ where: { AND: [...scope, { status: 'QUARANTINED' }] } }),
  ]);

  const items = rows.map((b) => ({
    id: b.id,
    batchNumber: b.batchNumber,
    expiryDate: b.expiryDate,
    receivedAt: b.receivedAt,
    qtyRemaining: b.qtyRemaining,
    status: b.status,
    costPrice: b.costPrice,
    product: b.product,
    location: {
      id: b.location.id,
      name: b.location.name,
      code: b.location.code,
      branchName: b.location.branch?.name ?? null,
      warehouseName: b.location.warehouse?.name ?? null,
    },
  }));

  return {
    ...listResponse(items, total, page, pageSize),
    summary: { active, expiringSoon: expiring, expired: expiredCount, quarantined },
  };
});
