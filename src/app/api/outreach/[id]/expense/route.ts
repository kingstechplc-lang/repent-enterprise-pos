// Repent Enterprise — outreach trip running expenses (fuel, transport, tolls,
// meals, airtime…). Recorded on the road; deducted from trip revenue for the
// true net. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const EXPENSE_CATEGORIES = ['FUEL', 'TRANSPORT', 'TOLLS', 'MEALS', 'AIRTIME', 'OTHER'] as const;

const createSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().int().min(1, 'Enter the amount.').max(1_000_000_00),
  note: z.string().trim().max(200).nullish(),
});

// POST /api/outreach/[id]/expense — add a running cost to a trip.
// Allowed at any point except CANCELLED (pre-trip fuel, on-the-road costs and
// post-trip corrections are all legitimate).
export const POST = route({ permission: 'outreach.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const trip = await db.outreachTrip.findFirst({ where: { id: ctx.params.id, orgId } });
  if (!trip) throw new ApiError(404, 'NOT_FOUND', 'This outreach trip does not exist.');
  if (trip.status === 'CANCELLED') {
    throw new ApiError(409, 'TRIP_CANCELLED', 'Expenses cannot be added to a cancelled trip.');
  }

  const expense = await db.outreachExpense.create({
    data: {
      orgId,
      tripId: trip.id,
      category: input.category,
      amount: input.amount,
      note: input.note ?? null,
      createdBy: ctx.user.id,
    },
  });

  await audit({
    orgId, branchId: trip.branchId, userId: ctx.user.id, action: 'OUTREACH_EXPENSE_ADD',
    entityType: 'OutreachTrip', entityId: trip.id,
    meta: { code: trip.code, category: input.category, amount: input.amount },
  });

  return { id: expense.id, amount: expense.amount, category: expense.category };
});

// DELETE /api/outreach/[id]/expense?expenseId=… — remove a mis-entered cost.
export const DELETE = route({ permission: 'outreach.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const expenseId = ctx.searchParams.get('expenseId');
  if (!expenseId) throw new ApiError(400, 'EXPENSE_ID_REQUIRED', 'Which expense should be removed?');

  const expense = await db.outreachExpense.findFirst({
    where: { id: expenseId, orgId, tripId: ctx.params.id },
    include: { trip: { select: { id: true, code: true, branchId: true, status: true } } },
  });
  if (!expense) throw new ApiError(404, 'NOT_FOUND', 'This expense does not exist on the trip.');
  if (expense.trip.status === 'CANCELLED') {
    throw new ApiError(409, 'TRIP_CANCELLED', 'A cancelled trip can no longer be edited.');
  }

  await db.outreachExpense.delete({ where: { id: expense.id } });

  await audit({
    orgId, branchId: expense.trip.branchId, userId: ctx.user.id, action: 'OUTREACH_EXPENSE_DELETE',
    entityType: 'OutreachTrip', entityId: expense.trip.id,
    meta: { code: expense.trip.code, category: expense.category, amount: expense.amount },
  });

  return { ok: true };
});
