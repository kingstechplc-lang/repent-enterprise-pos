// Repent Enterprise — stock transfers: paginated list + create (DRAFT, stock-checked).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode, CODE_PREFIX } from '@/lib/numbering';
import { TRANSFER_STATUS } from '@/lib/types';

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const status = ctx.searchParams.get('status')?.trim() ?? '';
  const fromLocationId = ctx.searchParams.get('fromLocationId')?.trim() ?? '';
  const toLocationId = ctx.searchParams.get('toLocationId')?.trim() ?? '';

  const where = {
    orgId,
    ...(q ? { code: { contains: q, mode: 'insensitive' } } : {}),
    ...(status && TRANSFER_STATUS.includes(status as (typeof TRANSFER_STATUS)[number]) ? { status } : {}),
    ...(fromLocationId ? { fromLocationId } : {}),
    ...(toLocationId ? { toLocationId } : {}),
  };

  const [total, transfers] = await Promise.all([
    db.stockTransfer.count({ where }),
    db.stockTransfer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true, code: true, status: true, createdAt: true, updatedAt: true, expectedDate: true, notes: true,
        fromLocation: { select: { id: true, name: true, code: true } },
        toLocation: { select: { id: true, name: true, code: true } },
        creator: { select: { id: true, name: true } },
        lines: { select: { qtyRequested: true, qtyApproved: true, qtyDispatched: true, qtyReceived: true } },
        _count: { select: { lines: true } },
      },
    }),
  ]);

  const items = transfers.map((t) => ({
    id: t.id,
    code: t.code,
    status: t.status,
    fromLocationId: t.fromLocation.id,
    fromLocationName: t.fromLocation.name,
    fromLocationCode: t.fromLocation.code,
    toLocationId: t.toLocation.id,
    toLocationName: t.toLocation.name,
    toLocationCode: t.toLocation.code,
    expectedDate: t.expectedDate,
    notes: t.notes,
    createdById: t.creator?.id ?? null,
    createdByName: t.creator?.name ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    lineCount: t._count.lines,
    totalQtyRequested: t.lines.reduce((s, l) => s + l.qtyRequested, 0),
    totalQtyApproved: t.lines.reduce((s, l) => s + (l.qtyApproved ?? 0), 0),
    totalQtyDispatched: t.lines.reduce((s, l) => s + (l.qtyDispatched ?? 0), 0),
    totalQtyReceived: t.lines.reduce((s, l) => s + (l.qtyReceived ?? 0), 0),
  }));

  return listResponse(items, total, page, pageSize);
});

const lineSchema = z.object({
  productId: z.string().min(1),
  qtyRequested: z.number().int().positive('Quantity must be greater than zero').max(1_000_000),
});

const createSchema = z.object({
  fromLocationId: z.string().min(1, 'A source location is required'),
  toLocationId: z.string().min(1, 'A destination location is required'),
  expectedDate: z.string().min(4).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  lines: z.array(lineSchema).min(1, 'Add at least one product line').max(200),
});

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const POST = route({ permission: 'inventory.transfer.create' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  if (input.fromLocationId === input.toLocationId) {
    throw new ApiError(400, 'SAME_LOCATION', 'Source and destination locations must be different.');
  }

  // No duplicate products — merge them client-side before submitting.
  const productIds = input.lines.map((l) => l.productId);
  if (new Set(productIds).size !== productIds.length) {
    throw new ApiError(400, 'DUPLICATE_PRODUCTS', 'The same product appears on more than one line. Combine the quantities instead.');
  }

  const transfer = await db.$transaction(async (tx) => {
    const [fromLocation, toLocation] = await Promise.all([
      tx.stockLocation.findFirst({ where: { id: input.fromLocationId, orgId } }),
      tx.stockLocation.findFirst({ where: { id: input.toLocationId, orgId } }),
    ]);
    if (!fromLocation || !fromLocation.isActive) throw new ApiError(400, 'LOCATION_INVALID', 'Source location not found or inactive.');
    if (!toLocation || !toLocation.isActive) throw new ApiError(400, 'LOCATION_INVALID', 'Destination location not found or inactive.');

    const products = await tx.product.findMany({ where: { id: { in: productIds }, orgId } });
    const productMap = new Map(products.map((p) => [p.id, p]));
    for (const line of input.lines) {
      const p = productMap.get(line.productId);
      if (!p || !p.isActive) throw new ApiError(400, 'PRODUCT_INVALID', `Product ${line.productId} is unavailable or inactive.`);
      if (!p.trackStock) throw new ApiError(400, 'NOT_STOCK_TRACKED', `${p.name} is not stock-tracked and cannot be transferred.`);
    }

    // Stock availability at the source (aggregate balance per product at that location).
    for (const line of input.lines) {
      const bal = await tx.inventoryBalance.aggregate({
        where: { productId: line.productId, locationId: fromLocation.id },
        _sum: { quantity: true },
      });
      const available = bal._sum.quantity ?? 0;
      if (available < line.qtyRequested) {
        const p = productMap.get(line.productId)!;
        throw new ApiError(
          400,
          'INSUFFICIENT_STOCK',
          `Insufficient stock at ${fromLocation.name} for ${p.name}: ${available} available, ${line.qtyRequested} requested.`,
          { productId: p.id, available, requested: line.qtyRequested },
        );
      }
    }

    const expectedDate = parseDate(input.expectedDate);
    if (input.expectedDate && !expectedDate) throw new ApiError(400, 'VALIDATION_ERROR', 'Expected date is invalid.');

    const [key, prefix] = CODE_PREFIX.transfer;
    const code = await nextCode(tx, orgId, key, prefix);

    return tx.stockTransfer.create({
      data: {
        orgId,
        code,
        fromLocationId: fromLocation.id,
        toLocationId: toLocation.id,
        status: 'DRAFT',
        expectedDate,
        notes: input.notes ?? null,
        createdBy: userId,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            qtyRequested: l.qtyRequested,
          })),
        },
      },
      include: {
        fromLocation: { select: { name: true } },
        toLocation: { select: { name: true } },
        lines: { include: { product: { select: { name: true } } } },
      },
    });
  });

  await audit({
    orgId, userId,
    action: 'transfer.created', entityType: 'StockTransfer', entityId: transfer.id,
    meta: {
      code: transfer.code,
      from: transfer.fromLocation.name,
      to: transfer.toLocation.name,
      lines: transfer.lines.map((l) => ({ product: l.product.name, qty: l.qtyRequested })),
      totalQty: transfer.lines.reduce((s, l) => s + l.qtyRequested, 0),
    },
  });

  return {
    id: transfer.id,
    code: transfer.code,
    status: transfer.status,
    fromLocationName: transfer.fromLocation.name,
    toLocationName: transfer.toLocation.name,
    lineCount: transfer.lines.length,
    totalQty: transfer.lines.reduce((s, l) => s + l.qtyRequested, 0),
  };
});
