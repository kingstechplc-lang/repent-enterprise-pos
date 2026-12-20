// Repent Enterprise — register session detail for cash-up review.
// Returns the full session totals, its cash movements (pay-ins / pay-outs) and
// the first/last sale times of the shift. Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'registers.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sessionId = ctx.searchParams.get('sessionId');
  if (!sessionId) throw new ApiError(400, 'SESSION_REQUIRED', 'A sessionId query parameter is required.');

  const session = await db.registerSession.findFirst({
    where: { id: sessionId, register: { orgId } },
    include: {
      register: { include: { branch: { select: { id: true, name: true } } } },
      user: { select: { id: true, name: true } },
      closer: { select: { id: true, name: true } },
      cashMovements: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } },
    },
  });
  if (!session) throw new ApiError(404, 'NOT_FOUND', 'Register session not found.');

  if (ctx.user.branchId && session.register.branchId !== ctx.user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'This register session belongs to another branch.');
  }

  const [firstSale, lastSale, salesAgg] = await Promise.all([
    db.sale.findFirst({
      where: { registerSessionId: sessionId },
      orderBy: { createdAt: 'asc' },
      select: { code: true, createdAt: true },
    }),
    db.sale.findFirst({
      where: { registerSessionId: sessionId, status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] } },
      orderBy: { createdAt: 'desc' },
      select: { code: true, createdAt: true },
    }),
    db.sale.aggregate({
      where: { registerSessionId: sessionId, status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] } },
      _count: true,
      _sum: { total: true },
    }),
  ]);

  const payins = session.cashMovements.filter((m) => m.type === 'PAYIN').reduce((s, m) => s + m.amount, 0);
  const payouts = session.cashMovements.filter((m) => m.type === 'PAYOUT').reduce((s, m) => s + m.amount, 0);
  const expectedCash =
    session.status === 'CLOSED'
      ? session.expectedCash
      : session.openingFloat + session.cashTotal + payins - payouts;

  return {
    id: session.id,
    status: session.status,
    register: session.register.name,
    branch: session.register.branch.name,
    cashierId: session.user.id,
    cashier: session.user.name,
    closedBy: session.closer?.name ?? null,
    openedAt: session.openedAt,
    closedAt: session.closedAt,
    openingFloat: session.openingFloat,
    cashSales: session.cashTotal,
    cardTotal: session.cardTotal,
    momoTotal: session.momoTotal,
    bankTotal: session.bankTotal,
    payins,
    payouts,
    expectedCash,
    countedCash: session.countedCash,
    variance: session.variance,
    note: session.note,
    salesCount: salesAgg._count,
    salesTotal: salesAgg._sum.total ?? 0,
    firstSale: firstSale ? { code: firstSale.code, at: firstSale.createdAt } : null,
    lastSale: lastSale ? { code: lastSale.code, at: lastSale.createdAt } : null,
    cashMovements: session.cashMovements.map((m) => ({
      id: m.id,
      type: m.type,
      amount: m.amount,
      reason: m.reason,
      expenseCategoryId: m.expenseCategoryId,
      createdBy: m.user?.name ?? null,
      createdAt: m.createdAt,
    })),
  };
});
