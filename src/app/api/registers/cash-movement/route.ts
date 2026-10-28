// Repent Enterprise — register cash movements (pay-in / pay-out).
// Payouts optionally create a paid expense (with journal) when a category is given.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { postExpensePaidJournal } from '@/lib/accounting';

export const POST = route({ permission: 'registers.manage' }, async (ctx) => {
  const input = validate(z.object({
    sessionId: z.string(),
    type: z.enum(['PAYIN', 'PAYOUT']),
    amount: z.number().int().positive(),
    reason: z.string().max(300),
    expenseCategoryId: z.string().nullish(),
  }), ctx.body);

  const session = await db.registerSession.findUnique({
    where: { id: input.sessionId },
    include: { register: { include: { branch: true } } },
  });
  if (!session || session.status !== 'OPEN') throw new ApiError(404, 'NOT_FOUND', 'Open register session not found.');
  if (ctx.user.branchId && session.register.branchId !== ctx.user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'This register belongs to another branch.');
  }

  let expenseId: string | null = null;
  await db.$transaction(async (tx) => {
    await tx.cashMovement.create({
      data: {
        registerSessionId: session.id, type: input.type, amount: input.amount,
        reason: input.reason, createdBy: ctx.user.id, expenseCategoryId: input.expenseCategoryId ?? null,
      },
    });
    if (input.type === 'PAYOUT' && input.expenseCategoryId) {
      const cat = await tx.expenseCategory.findFirst({ where: { id: input.expenseCategoryId, orgId: ctx.user.orgId! } });
      if (!cat) throw new ApiError(400, 'CATEGORY_INVALID', 'Expense category not found.');
      const expense = await tx.expense.create({
        data: {
          orgId: ctx.user.orgId!, branchId: session.register.branchId, categoryId: cat.id,
          amount: input.amount, date: new Date(), description: `Register pay-out: ${input.reason}`,
          payee: null, method: 'CASH', status: 'PAID', submittedBy: ctx.user.id,
          approvedBy: ctx.user.id, approvedAt: new Date(), paidAt: new Date(),
          note: `From ${session.register.name}`,
        },
      });
      await postExpensePaidJournal(tx, {
        orgId: ctx.user.orgId!, expenseId: expense.id, expenseAccountId: cat.accountId,
        amount: input.amount, method: 'CASH', userId: ctx.user.id,
      });
      expenseId = expense.id;
    }
  });

  await audit({
    orgId: ctx.user.orgId, branchId: session.register.branchId, userId: ctx.user.id,
    action: input.type === 'PAYOUT' ? 'register.payout' : 'register.payin',
    entityType: 'RegisterSession', entityId: session.id,
    meta: { amount: input.amount, reason: input.reason },
  });
  return { recorded: true, expenseId };
});
