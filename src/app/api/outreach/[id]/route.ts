// Repent Enterprise — outreach trip detail: view, edit (while PLANNED), cancel.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const lineSchema = z.object({
  productId: z.string().min(1),
  qty: z.number().int().positive().max(100000),
});

const patchSchema = z.object({
  destination: z.string().trim().min(2).max(120).optional(),
  vehiclePlate: z.string().trim().max(30).nullish(),
  cashFloat: z.number().int().min(0).max(1_000_000_00).nullish(),
  note: z.string().trim().max(500).nullish(),
  sourceLocationId: z.string().min(1).optional(),
  lines: z.array(lineSchema).min(1).optional(),
});

async function loadTrip(orgId: string, id: string) {
  const trip = await db.outreachTrip.findFirst({
    where: { id, orgId },
    include: {
      lines: {
        orderBy: { createdAt: 'asc' },
        include: { product: { select: { id: true, name: true, sku: true, trackStock: true, trackBatches: true } } },
      },
      sales: {
        orderBy: { createdAt: 'desc' },
        include: { payments: { select: { method: true, amount: true, reference: true } } },
      },
      expenses: {
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { name: true } } },
      },
      sourceLocation: { select: { id: true, name: true, code: true } },
      staff: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
    },
  });
  if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
  return trip;
}

// GET /api/outreach/[id]
export const GET = route({ permission: 'outreach.view' }, async (ctx) => {
  const trip = await loadTrip(ctx.user.orgId!, ctx.params.id);
  return {
    id: trip.id,
    code: trip.code,
    status: trip.status,
    destination: trip.destination,
    vehiclePlate: trip.vehiclePlate,
    cashFloat: trip.cashFloat,
    note: trip.note,
    salesCount: trip.salesCount,
    salesTotal: trip.salesTotal,
    cashCollected: trip.cashCollected,
    momoCollected: trip.momoCollected,
    bankCollected: trip.bankCollected,
    cardCollected: trip.cardCollected,
    cashCounted: trip.cashCounted,
    cashVariance: trip.cashVariance,
    departedAt: trip.departedAt,
    returnedAt: trip.returnedAt,
    completedAt: trip.completedAt,
    createdAt: trip.createdAt,
    branch: trip.branch,
    sourceLocation: trip.sourceLocation,
    staff: trip.staff,
    expenses: trip.expenses.map((e) => ({
      id: e.id,
      category: e.category,
      amount: e.amount,
      note: e.note,
      recordedBy: e.user.name,
      createdAt: e.createdAt,
    })),
    expenseTotal: trip.expenses.reduce((s, e) => s + e.amount, 0),
    lines: trip.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product.name,
      sku: l.product.sku,
      trackStock: l.product.trackStock,
      trackBatches: l.product.trackBatches,
      qtyLoaded: l.qtyLoaded,
      qtySold: l.qtySold,
      qtyRemaining: l.qtyLoaded - l.qtySold,
      qtyReturned: l.qtyReturned,
      qtyDamaged: l.qtyDamaged,
      unitPrice: l.unitPrice,
      costPrice: l.costPrice,
    })),
    sales: trip.sales.map((s) => ({
      id: s.id,
      code: s.code,
      total: s.total,
      note: s.note,
      createdAt: s.createdAt,
      payments: s.payments,
    })),
  };
});

// PATCH /api/outreach/[id] — edit while PLANNED (stock is still at the branch).
export const PATCH = route({ permission: 'outreach.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const trip = await db.outreachTrip.findFirst({ where: { id: ctx.params.id, orgId } });
  if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
  if (trip.status !== 'PLANNED') {
    throw new ApiError(409, 'TRIP_LOCKED', 'Only planned trips can be edited — this trip has already departed.');
  }

  await db.$transaction(async (tx) => {
    if (input.sourceLocationId) {
      const loc = await tx.stockLocation.findFirst({ where: { id: input.sourceLocationId, orgId, isActive: true } });
      if (!loc || loc.branchId !== trip.branchId) {
        throw new ApiError(400, 'LOCATION_WRONG_BRANCH', 'The loading location must belong to this trip\'s branch.');
      }
    }
    if (input.lines) {
      const productIds = [...new Set(input.lines.map((l) => l.productId))];
      const products = await tx.product.findMany({ where: { id: { in: productIds }, orgId, isActive: true } });
      const productMap = new Map(products.map((p) => [p.id, p]));
      if (productMap.size !== productIds.length) {
        throw new ApiError(400, 'PRODUCT_INVALID', 'A product on the trip is unavailable or inactive.');
      }
      await tx.outreachTripLine.deleteMany({ where: { tripId: trip.id } });
      await tx.outreachTripLine.createMany({
        data: input.lines.map((l) => {
          const p = productMap.get(l.productId)!;
          return { tripId: trip.id, productId: p.id, qtyLoaded: l.qty, unitPrice: p.retailPrice, costPrice: p.costPrice };
        }),
      });
    }
    await tx.outreachTrip.update({
      where: { id: trip.id },
      data: {
        ...(input.destination !== undefined ? { destination: input.destination } : {}),
        ...(input.vehiclePlate !== undefined ? { vehiclePlate: input.vehiclePlate ?? null } : {}),
        ...(input.cashFloat !== undefined ? { cashFloat: input.cashFloat ?? 0 } : {}),
        ...(input.note !== undefined ? { note: input.note ?? null } : {}),
        ...(input.sourceLocationId ? { sourceLocationId: input.sourceLocationId } : {}),
      },
    });
  });

  await audit({
    orgId, branchId: trip.branchId, userId: ctx.user.id, action: 'OUTREACH_TRIP_UPDATE',
    entityType: 'OutreachTrip', entityId: trip.id,
    meta: { code: trip.code },
  });

  return { ok: true };
});

// DELETE /api/outreach/[id] — cancel while PLANNED (no stock has moved yet).
export const DELETE = route({ permission: 'outreach.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const trip = await db.outreachTrip.findFirst({ where: { id: ctx.params.id, orgId } });
  if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
  if (trip.status !== 'PLANNED') {
    throw new ApiError(409, 'TRIP_LOCKED', 'Only planned trips can be cancelled. Return the stock first instead.');
  }

  await db.outreachTrip.update({ where: { id: trip.id }, data: { status: 'CANCELLED' } });

  await audit({
    orgId, branchId: trip.branchId, userId: ctx.user.id, action: 'OUTREACH_TRIP_CANCEL',
    entityType: 'OutreachTrip', entityId: trip.id, outcome: 'SUCCESS',
    meta: { code: trip.code },
  });

  return { ok: true };
});
