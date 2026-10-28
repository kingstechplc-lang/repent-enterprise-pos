// Repent Enterprise — stock movement ledger (append-only history of every stock
// change). Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { STOCK_MOVEMENT_TYPES } from '@/lib/types';
import { Prisma } from '@prisma/client';

const querySchema = z.object({
  productId: z.string().min(1).optional(),
  locationId: z.string().min(1).optional(),
  type: z.enum(STOCK_MOVEMENT_TYPES).optional(),
  dateFrom: z.string().min(4).optional(),
  dateTo: z.string().min(4).optional(),
});

function parseDate(v: string | undefined, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const input = validate(querySchema, {
    productId: sp.get('productId') ?? undefined,
    locationId: sp.get('locationId') ?? undefined,
    type: sp.get('type') ?? undefined,
    dateFrom: sp.get('dateFrom') ?? undefined,
    dateTo: sp.get('dateTo') ?? undefined,
  });
  const q = sp.get('q')?.trim() || null;
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId'));
  const { page, pageSize, take, skip } = pagination(sp);

  const from = parseDate(input.dateFrom);
  const to = parseDate(input.dateTo, true);

  const where: Prisma.StockMovementWhereInput = {
    product: { orgId, ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }] } : {}) },
    location: { orgId, ...(branchScope ? { branchId: branchScope } : {}) },
    ...(input.productId ? { productId: input.productId } : {}),
    ...(input.locationId ? { locationId: input.locationId } : {}),
    ...(input.type ? { type: input.type } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  const [total, rows] = await Promise.all([
    db.stockMovement.count({ where }),
    db.stockMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: {
        product: { select: { name: true, sku: true } },
        location: { select: { name: true, code: true, branch: { select: { name: true } } } },
        user: { select: { name: true } },
      },
    }),
  ]);

  const items = rows.map((m) => ({
    id: m.id,
    createdAt: m.createdAt,
    type: m.type,
    quantity: m.quantity,
    balanceAfter: m.balanceAfter,
    reason: m.reason,
    refType: m.refType,
    refId: m.refId,
    batchId: m.batchId,
    productId: m.productId,
    product: m.product,
    location: { name: m.location.name, code: m.location.code, branchName: m.location.branch?.name ?? null },
    user: m.user?.name ?? null,
  }));

  return listResponse(items, total, page, pageSize);
});
