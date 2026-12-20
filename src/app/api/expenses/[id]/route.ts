// Repent Enterprise — expense workflow actions: approve / reject / pay.
// Maker-checker: the approver must differ from the submitter (super admins are
// exempt). Payment posts the Dr expense / Cr cash-bank-momo journal exactly once.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { postExpensePaidJournal } from '@/lib/accounting';

const actionSchema = z.object({
  action: z.enum(['approve', 'reject', 'pay']),
  reason: z.string().trim().max(500).optional(),
});

export const PATCH = route({ permission: 'expenses.approve' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(actionSchema, ctx.body);

  const expense = await db.expense.findFirst({
    where: { id, orgId },
    include: { category: { include: { account: { select: { id: true, code: true, name: true } } } } },
  });
  if (!expense) throw new ApiError(404, 'NOT_FOUND', 'Expense not found.');

  // Branch-restricted users may only act on their branch's expenses (org-wide
  // expenses with branchId null remain accessible to everyone).
  if (ctx.user.branchId && expense.branchId && expense.branchId !== ctx.user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'This expense belongs to another branch.');
  }

  if (input.action === 'approve' || input.action === 'reject') {
    if (expense.status !== 'SUBMITTED') {
      throw new ApiError(409, 'INVALID_STATUS', `Only SUBMITTED expenses can be ${input.action}d (current status: ${expense.status}).`);
    }
    if (expense.submittedBy === ctx.user.id && !ctx.user.isSuperAdmin) {
      throw new ApiError(403, 'APPROVAL_SEPARATION', 'You cannot approve or reject an expense you submitted yourself.');
    }

    if (input.action === 'reject') {
      if (!input.reason || input.reason.length < 4) {
        throw new ApiError(400, 'REASON_REQUIRED', 'A rejection reason is required (min 4 characters).');
      }
      const updated = await db.expense.update({
        where: { id },
        data: { status: 'REJECTED', approvedBy: ctx.user.id, approvedAt: new Date() },
      });
      await audit({
        orgId,
        branchId: expense.branchId,
        userId: ctx.user.id,
        action: 'expense.rejected',
        entityType: 'Expense',
        entityId: id,
        reason: input.reason,
        meta: { description: expense.description, amount: expense.amount, submittedBy: expense.submittedBy },
      });
      return { id: updated.id, status: updated.status };
    }

    const updated = await db.expense.update({
      where: { id },
      data: { status: 'APPROVED', approvedBy: ctx.user.id, approvedAt: new Date() },
    });
    await audit({
      orgId,
      branchId: expense.branchId,
      userId: ctx.user.id,
      action: 'expense.approved',
      entityType: 'Expense',
      entityId: id,
      meta: { description: expense.description, amount: expense.amount, submittedBy: expense.submittedBy },
    });
    return { id: updated.id, status: updated.status };
  }

  // ---- pay: APPROVED → PAID + journal (Dr category account or 6900, Cr cash/bank/momo) ----
  if (expense.status !== 'APPROVED') {
    throw new ApiError(409, 'INVALID_STATUS', `Only APPROVED expenses can be paid (current status: ${expense.status}).`);
  }

  const expenseAccountId = expense.category.accountId ?? null;

  const updated = await db.$transaction(async (tx) => {
    const u = await tx.expense.update({ where: { id }, data: { status: 'PAID', paidAt: new Date() } });
    await postExpensePaidJournal(tx, {
      orgId,
      expenseId: id,
      expenseAccountId,
      amount: expense.amount,
      method: expense.method,
      userId: ctx.user.id,
    });
    return u;
  });

  await audit({
    orgId,
    branchId: expense.branchId,
    userId: ctx.user.id,
    action: 'expense.paid',
    entityType: 'Expense',
    entityId: id,
    meta: {
      description: expense.description,
      amount: expense.amount,
      method: expense.method,
      debitAccount: expenseAccountId
        ? `${expense.category.account!.code} ${expense.category.account!.name}`
        : '6900 Other Expenses',
      categoryName: expense.category.name,
    },
  });

  return { id: updated.id, status: updated.status, paidAt: updated.paidAt };
});
