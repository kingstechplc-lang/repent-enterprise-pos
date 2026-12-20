// Repent Enterprise — outreach trip departure: stock physically leaves the
// branch (FEFO batch allocation, full ledger audit). Developed and Powered by KINGSTECH PLC.
import { route, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { applyStockMovement, allocateBatchesFEFO } from '@/lib/inventory';

// POST /api/outreach/[id]/depart — PLANNED → ACTIVE. Stock moves OUT of the
// source location into the team's hands; unsold stock is only returned to
// stock on the trip's return step.
export const POST = route({ permission: 'outreach.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  const result = await db.$transaction(async (tx) => {
    const trip = await tx.outreachTrip.findFirst({
      where: { id: ctx.params.id, orgId },
      include: { lines: { include: { product: { select: { id: true, name: true, trackStock: true, trackBatches: true } } } } },
    });
    if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
    if (trip.status !== 'PLANNED') {
      throw new ApiError(409, 'TRIP_LOCKED', 'Only planned trips can depart.');
    }
    if (trip.lines.length === 0) throw new ApiError(400, 'EMPTY_TRIP', 'Load at least one product before departing.');

    for (const line of trip.lines) {
      // Stock-untracked products (services, made-to-order) ride along without
      // ledger movements — the trip still tracks their quantities.
      if (!line.product.trackStock) continue;

      if (line.product.trackBatches) {
        const allocs = await allocateBatchesFEFO(tx, line.productId, trip.sourceLocationId, line.qtyLoaded);
        for (const a of allocs) {
          await applyStockMovement(tx, {
            orgId, productId: line.productId, locationId: trip.sourceLocationId,
            batchId: a.batchId, type: 'OUTREACH_OUT', quantity: -a.qty,
            refType: 'OutreachTrip', refId: trip.id, reason: `Outreach departure — ${trip.destination}`,
            userId: ctx.user.id,
          });
        }
      } else {
        await applyStockMovement(tx, {
          orgId, productId: line.productId, locationId: trip.sourceLocationId,
          type: 'OUTREACH_OUT', quantity: -line.qtyLoaded,
          refType: 'OutreachTrip', refId: trip.id, reason: `Outreach departure — ${trip.destination}`,
          userId: ctx.user.id,
        });
      }
    }

    await tx.outreachTrip.update({
      where: { id: trip.id },
      data: { status: 'ACTIVE', departedAt: new Date() },
    });

    return { code: trip.code, lineCount: trip.lines.length };
  });

  await audit({
    orgId, userId: ctx.user.id, action: 'OUTREACH_TRIP_DEPART',
    entityType: 'OutreachTrip', entityId: ctx.params.id,
    meta: { code: result.code, lineCount: result.lineCount },
  });

  return { ok: true, code: result.code };
});
