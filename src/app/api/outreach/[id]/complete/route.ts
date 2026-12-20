// Repent Enterprise — outreach trip reconciliation: count the cash, book the
// variance, close the trip. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const schema = z.object({
  cashCounted: z.number().int().min(0).max(1_000_000_00).nullish(), // physically counted cash (float + takings)
  note: z.string().trim().max(400).nullish(),
});

// POST /api/outreach/[id]/complete — RETURNED → COMPLETED. Records what cash
// the team actually brings home versus the expected float + cash takings.
export const POST = route({ permission: 'outreach.reconcile' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;

  const result = await db.$transaction(async (tx) => {
    const trip = await tx.outreachTrip.findFirst({ where: { id: ctx.params.id, orgId } });
    if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
    if (trip.status !== 'RETURNED') {
      throw new ApiError(409, 'TRIP_NOT_RETURNED', 'The trip must bring its stock home (RETURNED) before it can be reconciled.');
    }

    const expected = trip.cashFloat + trip.cashCollected;
    const cashCounted = input.cashCounted ?? null;
    const cashVariance = cashCounted !== null ? cashCounted - expected : null;

    await tx.outreachTrip.update({
      where: { id: trip.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        cashCounted,
        cashVariance,
        ...(input.note ? { note: trip.note ? `${trip.note} | Close: ${input.note}` : `Close: ${input.note}` } : {}),
      },
    });

    return {
      code: trip.code,
      salesCount: trip.salesCount,
      salesTotal: trip.salesTotal,
      cashCollected: trip.cashCollected,
      momoCollected: trip.momoCollected,
      bankCollected: trip.bankCollected,
      cardCollected: trip.cardCollected,
      cashFloat: trip.cashFloat,
      expectedCash: expected,
      cashCounted,
      cashVariance,
    };
  });

  await audit({
    orgId, userId: ctx.user.id, action: 'OUTREACH_TRIP_COMPLETE',
    entityType: 'OutreachTrip', entityId: ctx.params.id,
    meta: {
      code: result.code, salesTotal: result.salesTotal,
      cashVariance: result.cashVariance,
    },
  });

  return result;
});
