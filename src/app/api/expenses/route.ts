// Repent Enterprise — expense register + expense submission.
// Expenses follow a SUBMITTED → APPROVED → PAID workflow (or REJECTED). The
// payment journal is posted only when the expense is paid. Org-wide expenses
// carry branchId = null and remain visible to branch-restricted users.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, resolveBranchScope, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { EXPENSE_STATUS } from '@/lib/types';
import { Prisma } from '@prisma/client';

function parseDate(v: string | null, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

const querySchema = z.object({
  status: z.enum(EXPENSE_STATUS).optional(),
  dateFrom: z.string().min(4).optional(),
  dateTo: z.string().min(4).optional(),
});

export const GET = route({ permission: 'expenses.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const input = validate(querySchema, {
    status: sp.get('status') ?? undefined,
    dateFrom: sp.get('dateFrom') ?? undefined,
    dateTo: sp.get('dateTo') ?? undefined,
  });
  const q = sp.get('q')?.trim() || null;
  const categoryId = sp.get('categoryId') || null;
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId'));
  const { page, pageSize, take, skip } = pagination(sp);

  const from = parseDate(input.dateFrom ?? null);
  const to = parseDate(input.dateTo ?? null, true);

  const where: Prisma.ExpenseWhereInput = {
    orgId,
    ...(input.status ? { status: input.status } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(q ? { OR: [{ description: { contains: q, mode: 'insensitive' } }, { payee: { contains: q, mode: 'insensitive' } }] } : {}),
    ...(from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    // Org-wide (branchId null) expenses stay visible to branch-restricted users.
    ...(branchScope ? { OR: [{ branchId: branchScope }, { branchId: null }] } : {}),
  };

  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const monthWhere: Prisma.ExpenseWhereInput = {
    orgId,
    date: { gte: monthStart },
    ...(branchScope ? { OR: [{ branchId: branchScope }, { branchId: null }] } : {}),
  };

  const [total, rows, monthGroups, monthCounts] = await Promise.all([
    db.expense.count({ where }),
    db.expense.findMany({
      where,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take,
      skip,
      include: {
        category: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        submitter: { select: { id: true, name: true } },
        approver: { select: { id: true, name: true } },
      },
    }),
    db.expense.groupBy({ by: ['status'], where: monthWhere, _sum: { amount: true } }),
    db.expense.groupBy({ by: ['status'], where: monthWhere, _count: true }),
  ]);

  const monthTotals: Record<string, number> = { SUBMITTED: 0, APPROVED: 0, PAID: 0, REJECTED: 0 };
  const monthCountBy: Record<string, number> = { SUBMITTED: 0, APPROVED: 0, PAID: 0, REJECTED: 0 };
  for (const g of monthGroups) monthTotals[g.status] = g._sum.amount ?? 0;
  for (const g of monthCounts) monthCountBy[g.status] = g._count;

  const items = rows.map((e) => ({
    id: e.id,
    date: e.date,
    description: e.description,
    categoryId: e.category.id,
    categoryName: e.category.name,
    branchId: e.branch?.id ?? null,
    branchName: e.branch?.name ?? null,
    amount: e.amount,
    payee: e.payee,
    method: e.method,
    reference: e.reference,
    note: e.note,
    status: e.status,
    submittedById: e.submitter?.id ?? null,
    submittedBy: e.submitter?.name ?? null,
    approvedBy: e.approver?.name ?? null,
    approvedAt: e.approvedAt,
    paidAt: e.paidAt,
    createdAt: e.createdAt,
  }));

  return { ...listResponse(items, total, page, pageSize), monthSummary: { totals: monthTotals, counts: monthCountBy } };
});

const createSchema = z.object({
  categoryId: z.string().min(1, 'Select an expense category'),
  amount: z.number().int('Amount must be a whole number of pesewas').positive('Amount must be greater than zero'),
  date: z.coerce.date(),
  description: z.string().trim().min(3, 'Describe the expense').max(500),
  payee: z.string().trim().max(160).optional(),
  method: z.enum(['CASH', 'BANK', 'MOMO'], { message: 'Method must be CASH, BANK or MOMO' }),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(1000).optional(),
  branchId: z.string().nullish(),
});

export const POST = route({ permission: 'expenses.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  const category = await db.expenseCategory.findFirst({ where: { id: input.categoryId, orgId } });
  if (!category) throw new ApiError(404, 'NOT_FOUND', 'Expense category not found.');

  // Branch-restricted users are forced to their own branch; org-wide users may
  // file an expense against a branch or leave it org-wide (null).
  const branchId = resolveBranchScope(ctx.user, input.branchId ?? null);

  const expense = await db.expense.create({
    data: {
      orgId,
      branchId,
      categoryId: input.categoryId,
      amount: input.amount,
      date: input.date,
      description: input.description,
      payee: input.payee ?? null,
      method: input.method,
      reference: input.reference ?? null,
      note: input.note ?? null,
      status: 'SUBMITTED',
      submittedBy: ctx.user.id,
    },
  });

  await audit({
    orgId,
    branchId,
    userId: ctx.user.id,
    action: 'expense.created',
    entityType: 'Expense',
    entityId: expense.id,
    meta: {
      description: expense.description,
      amount: expense.amount,
      method: expense.method,
      categoryName: category.name,
      payee: expense.payee,
    },
  });

  return { id: expense.id, status: expense.status };
});
