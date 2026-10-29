// Repent Enterprise — register session history with reconciliation summary.
import { route, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'registers.manage' }, async (ctx) => {
  const branchScope = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  const status = ctx.searchParams.get('status');
  const { take, skip, page, pageSize } = pagination(ctx.searchParams);

  const where = {
    ...(branchScope ? { register: { branchId: branchScope } } : {}),
    ...(status ? { status } : {}),
  };

  const [sessions, total] = await Promise.all([
    db.registerSession.findMany({
      where, orderBy: { openedAt: 'desc' }, take, skip,
      include: {
        register: { include: { branch: { select: { name: true } }, storefront: { select: { name: true } } } },
        user: { select: { id: true, name: true } },
        cashMovements: true,
      },
    }),
    db.registerSession.count({ where }),
  ]);

  return listResponse(sessions.map((s) => {
    const payins = s.cashMovements.filter((m) => m.type === 'PAYIN').reduce((x, m) => x + m.amount, 0);
    const payouts = s.cashMovements.filter((m) => m.type === 'PAYOUT').reduce((x, m) => x + m.amount, 0);
    return {
      id: s.id, status: s.status, register: s.register.name, branch: s.register.branch.name,
      shop: s.register.storefront?.name ?? null,
      cashierId: s.user.id, cashier: s.user.name, openedAt: s.openedAt, closedAt: s.closedAt,
      openingFloat: s.openingFloat, cashSales: s.cashTotal, cardTotal: s.cardTotal,
      momoTotal: s.momoTotal, bankTotal: s.bankTotal, payins, payouts,
      expectedCash: s.status === 'CLOSED' ? s.expectedCash : s.openingFloat + s.cashTotal + payins - payouts,
      countedCash: s.countedCash, variance: s.variance, note: s.note,
    };
  }), total, page, pageSize);
});
