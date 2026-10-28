// Repent Enterprise — close a register session with physical count reconciliation.
// Expected cash = opening float + cash sales − cash refunds + pay-ins − pay-outs.
// Card/momo/bank totals are reconciled separately (never counted as physical cash).
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const POST = route({ permission: 'registers.manage' }, async (ctx) => {
  const input = validate(z.object({
    sessionId: z.string(),
    countedCash: z.number().int().min(0),
    note: z.string().max(500).nullish(),
  }), ctx.body);

  const session = await db.registerSession.findUnique({
    where: { id: input.sessionId },
    include: { register: { include: { branch: true } }, cashMovements: true },
  });
  if (!session || session.status !== 'OPEN') throw new ApiError(404, 'NOT_FOUND', 'Open register session not found.');
  if (session.userId !== ctx.user.id && !ctx.user.isSuperAdmin && !ctx.user.permissions.includes('registers.reconcile')) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the session cashier or a manager can close this register.');
  }

  const payins = session.cashMovements.filter((m) => m.type === 'PAYIN').reduce((s, m) => s + m.amount, 0);
  const payouts = session.cashMovements.filter((m) => m.type === 'PAYOUT').reduce((s, m) => s + m.amount, 0);
  const expectedCash = session.openingFloat + session.cashTotal + payins - payouts;
  const variance = input.countedCash - expectedCash;

  await db.$transaction(async (tx) => {
    await tx.registerSession.update({
      where: { id: session.id },
      data: {
        status: 'CLOSED', closedAt: new Date(), closedBy: ctx.user.id,
        countedCash: input.countedCash, expectedCash, variance, note: input.note ?? null,
      },
    });
    if (Math.abs(variance) > 0) {
      // Cash variance notifications for managers (Notification model is org-scoped;
      // branch context is carried in the body text).
      await tx.notification.create({
        data: {
          orgId: ctx.user.orgId!,
          title: `Cash variance on ${session.register.name}`,
          body: `Closed with variance of ${(variance / 100).toFixed(2)}. ${input.note ?? ''}`.trim(),
          type: Math.abs(variance) > 5000 ? 'CRITICAL' : 'WARNING',
        },
      });
    }
  });

  await audit({
    orgId: ctx.user.orgId, branchId: session.register.branchId, userId: ctx.user.id,
    action: 'register.closed', entityType: 'RegisterSession', entityId: session.id,
    meta: { expectedCash, countedCash: input.countedCash, variance, cardTotal: session.cardTotal, momoTotal: session.momoTotal, bankTotal: session.bankTotal },
  });

  return {
    expectedCash, countedCash: input.countedCash, variance,
    cardTotal: session.cardTotal, momoTotal: session.momoTotal, bankTotal: session.bankTotal,
    cashSales: session.cashTotal, openingFloat: session.openingFloat, payins, payouts,
  };
});
