// Repent Enterprise — outreach supply service: trip list + creation.
// Field sales & delivery operations: load stock at the branch, go out to the
// people, sell/deliver, reconcile on return. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, requireBranch, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { Prisma } from '@prisma/client';

const lineSchema = z.object({
  productId: z.string().min(1),
  qty: z.number().int().positive().max(100000),
});

const createSchema = z.object({
  branchId: z.string().min(1),
  sourceLocationId: z.string().min(1),
  destination: z.string().trim().min(2).max(120),
  vehiclePlate: z.string().trim().max(30).nullish(),
  cashFloat: z.number().int().min(0).max(1_000_000_00).nullish(),
  note: z.string().trim().max(500).nullish(),
  lines: z.array(lineSchema).min(1, 'Load at least one product onto the trip.'),
});

// GET /api/outreach?status=&branchId=&q=&page=&pageSize=
export const GET = route({ permission: 'outreach.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const branchScope = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  const { take, skip, page, pageSize } = pagination(ctx.searchParams);

  const where: Prisma.OutreachTripWhereInput = {
    orgId,
    ...(branchScope ? { branchId: branchScope } : {}),
    ...(ctx.searchParams.get('status') ? { status: ctx.searchParams.get('status')! } : {}),
    ...(ctx.searchParams.get('q')
      ? { OR: [{ code: { contains: ctx.searchParams.get('q')!, mode: 'insensitive' } }, { destination: { contains: ctx.searchParams.get('q')!, mode: 'insensitive' } }] }
      : {}),
  };

  const [trips, total] = await Promise.all([
    db.outreachTrip.findMany({
      where, orderBy: { createdAt: 'desc' }, take, skip,
      include: {
        lines: { select: { qtyLoaded: true, qtySold: true } },
        sourceLocation: { select: { name: true } },
        staff: { select: { name: true } },
      },
    }),
    db.outreachTrip.count({ where }),
  ]);

  const items = trips.map((t) => ({
    id: t.id,
    code: t.code,
    status: t.status,
    destination: t.destination,
    vehiclePlate: t.vehiclePlate,
    staffName: t.staff.name,
    sourceLocationName: t.sourceLocation.name,
    totalLoaded: t.lines.reduce((s, l) => s + l.qtyLoaded, 0),
    totalSold: t.lines.reduce((s, l) => s + l.qtySold, 0),
    salesCount: t.salesCount,
    salesTotal: t.salesTotal,
    cashCollected: t.cashCollected,
    cashFloat: t.cashFloat,
    departedAt: t.departedAt,
    returnedAt: t.returnedAt,
    completedAt: t.completedAt,
    createdAt: t.createdAt,
  }));

  return listResponse(items, total, page, pageSize);
});

// POST /api/outreach — create a PLANNED trip (stock still at the branch).
export const POST = route({ permission: 'outreach.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const branchId = requireBranch(ctx.user, input.branchId);

  const result = await db.$transaction(async (tx) => {
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) throw new ApiError(400, 'BRANCH_INACTIVE', 'This branch is not active.');

    // Source location must be an active location of this branch.
    const loc = await tx.stockLocation.findFirst({
      where: { id: input.sourceLocationId, orgId, isActive: true },
    });
    if (!loc) throw new ApiError(400, 'LOCATION_INVALID', 'The loading location does not exist.');
    if (loc.branchId !== branchId) throw new ApiError(400, 'LOCATION_WRONG_BRANCH', 'Stock can only be loaded from this branch\'s own locations.');

    // Validate products (org-scoped, active) and snapshot prices.
    const productIds = [...new Set(input.lines.map((l) => l.productId))];
    const products = await tx.product.findMany({ where: { id: { in: productIds }, orgId, isActive: true } });
    const productMap = new Map(products.map((p) => [p.id, p]));
    for (const l of input.lines) {
      if (!productMap.has(l.productId)) {
        throw new ApiError(400, 'PRODUCT_INVALID', 'A product on the trip is unavailable or inactive.');
      }
    }

    const code = await nextCode(tx, orgId, 'OUTREACH', 'OTR');
    const trip = await tx.outreachTrip.create({
      data: {
        orgId,
        branchId,
        code,
        status: 'PLANNED',
        sourceLocationId: loc.id,
        destination: input.destination,
        vehiclePlate: input.vehiclePlate ?? null,
        cashFloat: input.cashFloat ?? 0,
        staffId: ctx.user.id,
        note: input.note ?? null,
        lines: {
          create: input.lines.map((l) => {
            const p = productMap.get(l.productId)!;
            return { productId: p.id, qtyLoaded: l.qty, unitPrice: p.retailPrice, costPrice: p.costPrice };
          }),
        },
      },
      include: { lines: true },
    });
    return trip;
  });

  await audit({
    orgId, branchId, userId: ctx.user.id, action: 'OUTREACH_TRIP_CREATE',
    entityType: 'OutreachTrip', entityId: result.id,
    meta: { code: result.code, destination: result.destination, lineCount: result.lines.length },
  });

  return { id: result.id, code: result.code };
});
