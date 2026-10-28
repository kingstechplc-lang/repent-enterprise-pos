// Repent Enterprise — stocktakes: paginated list + create (DRAFT count sheet
// pre-filled from current balances). Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode, CODE_PREFIX } from '@/lib/numbering';
import { STOCKTAKE_STATUS } from '@/lib/types';

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const status = ctx.searchParams.get('status')?.trim() ?? '';
  const locationId = ctx.searchParams.get('locationId')?.trim() ?? '';

  const where = {
    orgId,
    ...(q ? { code: { contains: q, mode: 'insensitive' } } : {}),
    ...(status && STOCKTAKE_STATUS.includes(status as (typeof STOCKTAKE_STATUS)[number]) ? { status } : {}),
    ...(locationId ? { locationId } : {}),
  };

  const [total, stocktakes] = await Promise.all([
    db.stocktake.count({ where }),
    db.stocktake.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true, code: true, type: true, isBlind: true, status: true, createdAt: true, approvedAt: true, note: true,
        location: { select: { id: true, name: true, code: true } },
        creator: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
        lines: { select: { expectedQty: true, countedQty: true, variance: true } },
        _count: { select: { lines: true } },
      },
    }),
  ]);

  const items = stocktakes.map((s) => {
    const varianceLines = s.lines.filter((l) => (l.variance ?? 0) !== 0);
    return {
      id: s.id,
      code: s.code,
      type: s.type,
      isBlind: s.isBlind,
      status: s.status,
      note: s.note,
      locationId: s.location.id,
      locationName: s.location.name,
      locationCode: s.location.code,
      createdById: s.creator?.id ?? null,
      createdByName: s.creator?.name ?? null,
      approvedById: s.approver?.id ?? null,
      approvedByName: s.approver?.name ?? null,
      createdAt: s.createdAt,
      approvedAt: s.approvedAt,
      lineCount: s._count.lines,
      countedCount: s.lines.filter((l) => l.countedQty !== null).length,
      varianceCount: varianceLines.length,
      totalVariance: varianceLines.reduce((sum, l) => sum + (l.variance ?? 0), 0),
    };
  });

  return listResponse(items, total, page, pageSize);
});

const createSchema = z.object({
  locationId: z.string().min(1, 'A stock location is required'),
  type: z.enum(['FULL', 'PARTIAL']),
  isBlind: z.boolean().default(false),
  productIds: z.array(z.string().min(1)).max(500).nullish(),
});

export const POST = route({ permission: 'inventory.count' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  if (input.type === 'PARTIAL' && (!input.productIds || input.productIds.length === 0)) {
    throw new ApiError(400, 'PRODUCTS_REQUIRED', 'A partial stocktake needs at least one selected product.');
  }

  const stocktake = await db.$transaction(async (tx) => {
    const location = await tx.stockLocation.findFirst({ where: { id: input.locationId, orgId } });
    if (!location || !location.isActive) throw new ApiError(400, 'LOCATION_INVALID', 'Stock location not found or inactive.');

    // Expected quantities from current balances (aggregated across variants).
    let expected = new Map<string, number>();
    if (input.type === 'PARTIAL') {
      const uniqueIds = [...new Set(input.productIds!)];
      const products = await tx.product.findMany({ where: { id: { in: uniqueIds }, orgId } });
      const found = new Set(products.map((p) => p.id));
      for (const pid of uniqueIds) {
        if (!found.has(pid)) throw new ApiError(400, 'PRODUCT_INVALID', `Product ${pid} not found.`);
      }
      const balances = await tx.inventoryBalance.findMany({
        where: { productId: { in: uniqueIds }, locationId: location.id },
        select: { productId: true, quantity: true },
      });
      for (const b of balances) expected.set(b.productId, (expected.get(b.productId) ?? 0) + b.quantity);
    } else {
      // FULL: every product that has a balance row at this location.
      const balances = await tx.inventoryBalance.findMany({
        where: { locationId: location.id },
        select: { productId: true, quantity: true },
      });
      for (const b of balances) expected.set(b.productId, (expected.get(b.productId) ?? 0) + b.quantity);
    }

    const [key, prefix] = CODE_PREFIX.stocktake;
    const code = await nextCode(tx, orgId, key, prefix);

    return tx.stocktake.create({
      data: {
        orgId,
        locationId: location.id,
        code,
        type: input.type,
        isBlind: input.isBlind,
        status: 'DRAFT',
        createdBy: userId,
        lines: {
          create: [...expected.entries()].map(([productId, qty]) => ({
            productId,
            expectedQty: qty,
          })),
        },
      },
      include: {
        location: { select: { name: true } },
        lines: { select: { expectedQty: true } },
      },
    });
  });

  await audit({
    orgId, userId,
    action: 'stocktake.created', entityType: 'Stocktake', entityId: stocktake.id,
    meta: {
      code: stocktake.code,
      location: stocktake.location.name,
      type: stocktake.type,
      isBlind: stocktake.isBlind,
      lineCount: stocktake.lines.length,
      expectedTotal: stocktake.lines.reduce((s, l) => s + l.expectedQty, 0),
    },
  });

  return {
    id: stocktake.id,
    code: stocktake.code,
    status: stocktake.status,
    type: stocktake.type,
    isBlind: stocktake.isBlind,
    locationName: stocktake.location.name,
    lineCount: stocktake.lines.length,
  };
});
