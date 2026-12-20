// Repent Enterprise — outreach trip return: unsold stock comes back to the
// branch; damaged/lost goods are written off. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { applyStockMovement } from '@/lib/inventory';

const schema = z.object({
  lines: z.array(z.object({
    tripLineId: z.string().min(1),
    qtyReturned: z.number().int().min(0).max(100000).nullish(), // defaults to loaded − sold − damaged
    qtyDamaged: z.number().int().min(0).max(100000).nullish(), // written off, never re-stocked
  })).min(1),
  note: z.string().trim().max(400).nullish(),
});

// POST /api/outreach/[id]/return — ACTIVE → RETURNED. Each line records how
// much physical stock came back; the ledger gets OUTREACH_IN for restock and
// WRITE_OFF for damage/loss.
export const POST = route({ permission: 'outreach.manage' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;

  const summary = await db.$transaction(async (tx) => {
    const trip = await tx.outreachTrip.findFirst({
      where: { id: ctx.params.id, orgId },
      include: { lines: { include: { product: { select: { id: true, name: true, trackStock: true } } } } },
    });
    if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
    if (trip.status !== 'ACTIVE') {
      throw new ApiError(409, 'TRIP_NOT_ACTIVE', 'Only an out-of-branch trip (ACTIVE) can return stock.');
    }

    const lineMap = new Map(trip.lines.map((l) => [l.id, l]));
    let totalReturned = 0, totalDamaged = 0;

    for (const l of input.lines) {
      const tl = lineMap.get(l.tripLineId);
      if (!tl) throw new ApiError(400, 'LINE_INVALID', 'One of the items does not belong to this trip.');

      const unsold = tl.qtyLoaded - tl.qtySold;
      const damaged = l.qtyDamaged ?? 0;
      const returned = l.qtyReturned ?? Math.max(0, unsold - damaged);
      if (damaged > unsold) {
        throw new ApiError(400, 'OVER_DAMAGED', `Cannot write off more than the ${unsold} unsold units of ${tl.product.name}.`);
      }
      if (returned + damaged > unsold) {
        throw new ApiError(400, 'OVER_RETURNED', `${tl.product.name}: only ${unsold} units unsold (sold ${tl.qtySold} of ${tl.qtyLoaded}).`);
      }

      if (tl.product.trackStock) {
        if (returned > 0) {
          // NOTE: returned units re-enter the location's untracked pool
          // (batch quantities stay reduced) — this can never block sales and
          // keeps the write-off path simple and safe.
          await applyStockMovement(tx, {
            orgId, productId: tl.productId, locationId: trip.sourceLocationId,
            type: 'OUTREACH_IN', quantity: returned,
            refType: 'OutreachTrip', refId: trip.id, reason: `Outreach return — ${trip.destination}`,
            userId: ctx.user.id,
          });
        }
        if (damaged > 0) {
          await applyStockMovement(tx, {
            orgId, productId: tl.productId, locationId: trip.sourceLocationId,
            type: 'WRITE_OFF', quantity: -damaged,
            refType: 'OutreachTrip', refId: trip.id, reason: `Outreach damage/loss — ${trip.destination}`,
            userId: ctx.user.id,
          });
        }
      }

      await tx.outreachTripLine.update({
        where: { id: tl.id },
        data: { qtyReturned: returned, qtyDamaged: damaged },
      });
      totalReturned += returned;
      totalDamaged += damaged;
    }

    await tx.outreachTrip.update({
      where: { id: trip.id },
      data: {
        status: 'RETURNED',
        returnedAt: new Date(),
        ...(input.note ? { note: trip.note ? `${trip.note} | Return: ${input.note}` : `Return: ${input.note}` } : {}),
      },
    });

    return { code: trip.code, totalReturned, totalDamaged };
  });

  await audit({
    orgId, userId: ctx.user.id, action: 'OUTREACH_TRIP_RETURN',
    entityType: 'OutreachTrip', entityId: ctx.params.id,
    meta: { code: summary.code, returned: summary.totalReturned, damaged: summary.totalDamaged },
  });

  return summary;
});
