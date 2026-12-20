// Repent Enterprise — purchase orders: paginated list + create (DRAFT, server-totalled).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { PO_STATUS } from '@/lib/types';

export const GET = route({ permission: 'purchases.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const status = ctx.searchParams.get('status')?.trim() ?? '';
  const supplierId = ctx.searchParams.get('supplierId')?.trim() ?? '';

  const where = {
    orgId,
    ...(q ? { OR: [
      { code: { contains: q, mode: 'insensitive' } },
      { supplier: { name: { contains: q, mode: 'insensitive' } } },
    ] } : {}),
    ...(status && PO_STATUS.includes(status as (typeof PO_STATUS)[number]) ? { status } : {}),
    ...(supplierId ? { supplierId } : {}),
  };

  const [total, purchaseOrders] = await Promise.all([
    db.purchaseOrder.count({ where }),
    db.purchaseOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      select: {
        id: true, code: true, status: true, total: true, expectedDate: true, createdAt: true, updatedAt: true,
        supplier: { select: { id: true, name: true } },
        destinationLocation: { select: { id: true, name: true, code: true } },
        creator: { select: { id: true, name: true } },
        lines: { select: { qtyOrdered: true, qtyReceived: true } },
        _count: { select: { lines: true, goodsReceipts: true } },
      },
    }),
  ]);

  const items = purchaseOrders.map((po) => ({
    id: po.id,
    code: po.code,
    status: po.status,
    total: po.total,
    expectedDate: po.expectedDate,
    createdAt: po.createdAt,
    updatedAt: po.updatedAt,
    supplierId: po.supplier.id,
    supplierName: po.supplier.name,
    destinationLocationId: po.destinationLocation?.id ?? null,
    destinationLocationName: po.destinationLocation?.name ?? null,
    createdByName: po.creator?.name ?? null,
    createdById: po.creator?.id ?? null,
    lineCount: po._count.lines,
    receiptCount: po._count.goodsReceipts,
    qtyOrdered: po.lines.reduce((s, l) => s + l.qtyOrdered, 0),
    qtyReceived: po.lines.reduce((s, l) => s + l.qtyReceived, 0),
  }));

  return listResponse(items, total, page, pageSize);
});

const lineSchema = z.object({
  productId: z.string().min(1),
  qtyOrdered: z.number().int().positive('Quantity must be greater than zero').max(1_000_000),
  unitCost: z.number().int().min(0, 'Unit cost cannot be negative'),
  note: z.string().trim().max(300).nullish(),
});

const createSchema = z.object({
  supplierId: z.string().min(1, 'A supplier is required'),
  destinationLocationId: z.string().min(1).nullish(),
  expectedDate: z.string().min(4).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  lines: z.array(lineSchema).min(1, 'Add at least one product line'),
});

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const POST = route({ permission: 'purchases.create' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const result = await db.$transaction(async (tx) => {
    const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, orgId } });
    if (!supplier) throw new ApiError(400, 'SUPPLIER_INVALID', 'Supplier not found.');
    if (!supplier.isActive) throw new ApiError(400, 'SUPPLIER_INACTIVE', 'This supplier is inactive. Reactivate it before ordering.');

    let destinationLocationId: string | null = null;
    if (input.destinationLocationId) {
      const location = await tx.stockLocation.findFirst({
        where: { id: input.destinationLocationId, orgId },
      });
      if (!location || !location.isActive) throw new ApiError(400, 'LOCATION_INVALID', 'Destination location not found or inactive.');
      destinationLocationId = location.id;
    }

    const productIds = [...new Set(input.lines.map((l) => l.productId))];
    const products = await tx.product.findMany({ where: { id: { in: productIds }, orgId } });
    const productMap = new Map(products.map((p) => [p.id, p]));
    for (const line of input.lines) {
      const p = productMap.get(line.productId);
      if (!p || !p.isActive) throw new ApiError(400, 'PRODUCT_INVALID', `Product ${line.productId} is unavailable or inactive.`);
    }

    const expectedDate = parseDate(input.expectedDate);
    if (input.expectedDate && !expectedDate) throw new ApiError(400, 'VALIDATION_ERROR', 'Expected date is invalid.');

    const total = input.lines.reduce((sum, l) => sum + l.qtyOrdered * l.unitCost, 0);
    const code = await nextCode(tx, orgId, 'po', 'PO');

    return tx.purchaseOrder.create({
      data: {
        orgId,
        supplierId: supplier.id,
        destinationLocationId,
        code,
        status: 'DRAFT',
        expectedDate,
        notes: input.notes ?? null,
        total,
        createdBy: userId,
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            qtyOrdered: l.qtyOrdered,
            unitCost: l.unitCost,
            note: l.note ?? null,
          })),
        },
      },
      include: {
        supplier: { select: { id: true, name: true } },
        destinationLocation: { select: { id: true, name: true, code: true } },
        creator: { select: { id: true, name: true } },
        lines: { include: { product: { select: { id: true, name: true, sku: true } } } },
      },
    });
  });

  await audit({
    orgId, userId,
    action: 'purchase.created', entityType: 'PurchaseOrder', entityId: result.id,
    meta: { code: result.code, supplier: result.supplier.name, total: result.total, lines: result.lines.length },
  });

  return {
    id: result.id,
    code: result.code,
    status: result.status,
    total: result.total,
    supplierName: result.supplier.name,
    createdByName: result.creator?.name ?? null,
    lineCount: result.lines.length,
    qtyOrdered: result.lines.reduce((s, l) => s + l.qtyOrdered, 0),
    qtyReceived: 0,
  };
});
