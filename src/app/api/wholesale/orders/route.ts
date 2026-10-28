// Repent Enterprise — wholesale orders & quotations: paginated pipeline list + creation
// with SERVER-SIDE price resolution (resolveWholesaleUnitPrice — client prices are
// never trusted). Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { resolveWholesaleUnitPrice, taxPortionInclusive } from '@/lib/pricing';
import { pctOf } from '@/lib/money';
import { WHOLESALE_ORDER_STATUS, WHOLESALE_ORDER_TYPE } from '@/lib/types';

/** Reads the wholesale approval threshold from Settings (minor units). */
export async function approvalThresholdMinor(tx: { setting: { findFirst: (a: any) => Promise<any> } }, orgId: string): Promise<number> {
  const row = await tx.setting.findFirst({ where: { orgId, key: 'wholesale' } });
  if (row) {
    try {
      const parsed = JSON.parse(row.value);
      const v = parsed?.requireApprovalOverMinor;
      if (typeof v === 'number' && v >= 0) return Math.round(v);
    } catch {
      /* malformed setting — fall back to default */
    }
  }
  return 1_000_000;
}

// ---------- GET: pipeline list ----------

const GROUPS: Record<string, { type?: string; status?: { in: string[] } }> = {
  all: {},
  quotes: { type: 'QUOTE' },
  approval: { status: { in: ['SUBMITTED'] } },
  fulfilment: { status: { in: ['APPROVED', 'PICKING', 'PACKED'] } },
  dispatched: { status: { in: ['DISPATCHED', 'DELIVERED'] } },
  invoiced: { status: { in: ['INVOICED', 'COMPLETED'] } },
};

export const GET = route({ permission: 'wholesale.orders.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);

  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const status = ctx.searchParams.get('status') ?? '';
  const type = ctx.searchParams.get('type') ?? '';
  const customerId = ctx.searchParams.get('customerId') ?? '';
  const group = ctx.searchParams.get('group') ?? 'all';
  const dateFrom = ctx.searchParams.get('dateFrom');
  const dateTo = ctx.searchParams.get('dateTo');

  if (status && !(WHOLESALE_ORDER_STATUS as readonly string[]).includes(status)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid status filter.');
  }
  if (type && !(WHOLESALE_ORDER_TYPE as readonly string[]).includes(type)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid type filter.');
  }

  const groupWhere = GROUPS[group] ?? {};

  const where = {
    orgId,
    ...groupWhere,
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
    ...(customerId ? { customerId } : {}),
    ...(dateFrom || dateTo
      ? {
          createdAt: {
            ...(dateFrom ? { gte: new Date(`${dateFrom}T00:00:00.000Z`) } : {}),
            ...(dateTo ? { lte: new Date(`${dateTo}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
    ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { customer: { name: { contains: q, mode: 'insensitive' } } }] } : {}),
    // Branch-restricted staff only see orders fulfilled from their own branch.
    ...(ctx.user.branchId ? { branchId: ctx.user.branchId } : {}),
  };

  const [rows, total] = await Promise.all([
    db.wholesaleOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      include: {
        customer: { select: { name: true, businessName: true } },
        creator: { select: { name: true } },
        _count: { select: { lines: true } },
      },
    }),
    db.wholesaleOrder.count({ where }),
  ]);

  return listResponse(
    rows.map((o) => ({
      id: o.id,
      code: o.code,
      type: o.type,
      status: o.status,
      customerName: o.customer.businessName || o.customer.name,
      fulfilment: o.fulfilment,
      total: o.total,
      paymentStatus: o.paymentStatus,
      createdByName: o.creator?.name ?? null,
      createdAt: o.createdAt,
      requestedDate: o.requestedDate,
      lineCount: o._count.lines,
    })),
    total,
    page,
    pageSize,
  );
});

// ---------- POST: create order / quotation ----------

const createLineSchema = z.object({
  productId: z.string().min(1, 'Product is required.'),
  qty: z.number().int('Quantity must be a whole number.').positive('Quantity must be greater than zero.').max(1_000_000),
  discount: z.number().int('Discount must be an integer amount of pesewas.').min(0, 'Discount cannot be negative.').max(1_000_000_000).optional(),
});

const createSchema = z.object({
  customerId: z.string().min(1, 'Customer is required.'),
  type: z.enum(WHOLESALE_ORDER_TYPE),
  fulfilment: z.enum(['PICKUP', 'DELIVERY']),
  sourceLocationId: z.string().min(1, 'Source location is required.'),
  requestedDate: z.string().min(4).nullish(),
  notes: z.string().trim().max(2000).nullish(),
  sendQuote: z.boolean().optional(),
  lines: z.array(createLineSchema).min(1, 'Add at least one product line.'),
});

export const POST = route({ permission: 'wholesale.orders.view' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const requiredPerm = input.type === 'QUOTE' ? 'wholesale.quotes.create' : 'wholesale.orders.create';
  if (!ctx.user.isSuperAdmin && !ctx.user.permissions.includes(requiredPerm)) {
    throw new ApiError(403, 'FORBIDDEN', input.type === 'QUOTE' ? 'You do not have permission to create quotations.' : 'You do not have permission to create wholesale orders.');
  }

  const order = await db.$transaction(
    async (tx) => {
      // Customer must be an ACTIVE wholesale account.
      const customer = await tx.customer.findFirst({
        where: { id: input.customerId, orgId },
        include: { priceList: { select: { id: true, name: true } } },
      });
      if (!customer) throw new ApiError(400, 'CUSTOMER_INVALID', 'Customer not found.');
      if (customer.type !== 'WHOLESALE') {
        throw new ApiError(400, 'CUSTOMER_INVALID', `${customer.name} is not a wholesale account. Only WHOLESALE customers can place wholesale orders.`);
      }
      if (!customer.isActive || customer.wholesaleStatus !== 'ACTIVE') {
        throw new ApiError(400, 'CUSTOMER_INACTIVE', `${customer.name} is not an active wholesale account (status: ${customer.wholesaleStatus}).`);
      }

      // Source location: must exist, be active, and respect branch scope.
      const location = await tx.stockLocation.findFirst({ where: { id: input.sourceLocationId, orgId } });
      if (!location || !location.isActive) {
        throw new ApiError(400, 'LOCATION_INVALID', 'Source location not found or inactive.');
      }
      if (ctx.user.branchId && location.branchId !== ctx.user.branchId) {
        throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only create orders fulfilled from your own branch locations.');
      }

      // No duplicate product lines (qty breaks resolve per line).
      const ids = input.lines.map((l) => l.productId);
      if (new Set(ids).size !== ids.length) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Each product may only appear once — merge duplicate lines into a single quantity.');
      }

      const products = await tx.product.findMany({
        where: { id: { in: ids }, orgId },
        include: { taxCategory: { select: { rateBp: true } } },
      });
      const productMap = new Map(products.map((p) => [p.id, p]));

      const org = await tx.organization.findUnique({ where: { id: orgId } });
      if (!org) throw new ApiError(500, 'INTERNAL', 'Organization not found.');
      const taxInclusive = org.taxInclusive;

      let subtotal = 0;
      let discountTotal = 0;
      let taxTotal = 0;
      const lineData: {
        productId: string; productName: string; sku: string; qty: number;
        unitPrice: number; discount: number; lineTotal: number;
      }[] = [];

      for (const line of input.lines) {
        const product = productMap.get(line.productId);
        if (!product || !product.isActive) {
          throw new ApiError(400, 'PRODUCT_INVALID', 'One of the products is unavailable or inactive.');
        }
        // SERVER-SIDE price resolution — the client never supplies a price.
        const unitPrice = await resolveWholesaleUnitPrice(tx, {
          product: { id: product.id, retailPrice: product.retailPrice, wholesalePrice: product.wholesalePrice },
          priceListId: customer.priceListId,
          qty: line.qty,
        });
        const gross = unitPrice * line.qty;
        const discount = Math.min(line.discount ?? 0, gross);
        const lineTotal = gross - discount;
        const rateBp = product.taxCategory?.rateBp ?? 0;
        const taxAmount = taxInclusive ? taxPortionInclusive(lineTotal, rateBp) : pctOf(lineTotal, rateBp);

        subtotal += gross;
        discountTotal += discount;
        taxTotal += taxAmount;
        lineData.push({
          productId: product.id,
          productName: product.name,
          sku: product.sku,
          qty: line.qty,
          unitPrice,
          discount,
          lineTotal,
        });
      }

      const total = taxInclusive ? subtotal - discountTotal : subtotal - discountTotal + taxTotal;
      const code = await nextCode(tx, orgId, 'wholesale', 'WSO');

      const isQuote = input.type === 'QUOTE';
      const initialStatus = isQuote && input.sendQuote ? 'QUOTED' : 'DRAFT';

      const created = await tx.wholesaleOrder.create({
        data: {
          orgId,
          branchId: location.branchId,
          customerId: customer.id,
          code,
          type: input.type,
          status: initialStatus,
          fulfilment: input.fulfilment,
          sourceLocationId: location.id,
          requestedDate: input.requestedDate ? new Date(input.requestedDate) : null,
          subtotal,
          discountTotal,
          taxTotal,
          total,
          notes: input.notes ?? null,
          createdBy: userId,
          lines: { create: lineData },
          events: {
            create: {
              fromStatus: null,
              toStatus: initialStatus,
              userId,
              note: isQuote
                ? initialStatus === 'QUOTED'
                  ? 'Quotation created and sent to customer'
                  : 'Quotation created as draft'
                : 'Wholesale order created',
            },
          },
        },
      });

      return {
        id: created.id,
        code: created.code,
        type: created.type,
        status: created.status,
        total: created.total,
        customerName: customer.businessName || customer.name,
        lineCount: lineData.length,
      };
    },
    { timeout: 30000 },
  );

  await audit({
    orgId,
    userId,
    action: input.type === 'QUOTE' ? 'wholesale.quote.created' : 'wholesale.order.created',
    entityType: 'WholesaleOrder',
    entityId: order.id,
    meta: { code: order.code, type: order.type, total: order.total, lines: order.lineCount, customer: order.customerName },
  });

  return order;
});
