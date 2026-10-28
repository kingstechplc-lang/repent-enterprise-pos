// Repent Enterprise — expense categories with linked expense accounts.
// A category with a linked account posts its payment journal against that
// account; categories without one post to 6900 (Other Expenses).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'expenses.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  const categories = await db.expenseCategory.findMany({
    where: { orgId },
    orderBy: { name: 'asc' },
    include: {
      account: { select: { id: true, code: true, name: true } },
      _count: { select: { expenses: true } },
    },
  });

  const items = categories.map((c) => ({
    id: c.id,
    name: c.name,
    accountId: c.account?.id ?? null,
    accountCode: c.account?.code ?? null,
    accountName: c.account?.name ?? null,
    expenseCount: c._count.expenses,
  }));

  return { items };
});

const createSchema = z.object({
  name: z.string().trim().min(2, 'Category name is required').max(120),
  accountCode: z.string().trim().max(20).optional(),
});

export const POST = route({ permission: 'expenses.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  const duplicate = await db.expenseCategory.findFirst({ where: { orgId, name: input.name } });
  if (duplicate) throw new ApiError(409, 'CATEGORY_EXISTS', `An expense category named "${input.name}" already exists.`);

  let accountId: string | null = null;
  let linkedAccount: { code: string; name: string } | null = null;
  if (input.accountCode) {
    const account = await db.account.findFirst({ where: { orgId, code: input.accountCode } });
    if (!account) throw new ApiError(400, 'INVALID_ACCOUNT', `Account ${input.accountCode} does not exist in your chart of accounts.`);
    accountId = account.id;
    linkedAccount = { code: account.code, name: account.name };
  }

  const category = await db.expenseCategory.create({
    data: { orgId, name: input.name, accountId },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'expense.category_created',
    entityType: 'ExpenseCategory',
    entityId: category.id,
    meta: { name: category.name, accountCode: linkedAccount?.code ?? null, postsTo: linkedAccount ? `${linkedAccount.code} ${linkedAccount.name}` : '6900 Other Expenses' },
  });

  return {
    id: category.id,
    name: category.name,
    accountId: category.accountId,
    accountCode: linkedAccount?.code ?? null,
    accountName: linkedAccount?.name ?? null,
    expenseCount: 0,
  };
});
