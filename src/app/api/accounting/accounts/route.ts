// Repent Enterprise — chart of accounts: list with live balances + account creation.
// Balances are computed from POSTED journal lines only (a reversal excludes the
// original entry and posts its inverse, so the net effect is always zero).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { ACCOUNT_TYPES } from '@/lib/types';

export const GET = route({ permission: 'accounting.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  const [accounts, lineTotals] = await Promise.all([
    db.account.findMany({ where: { orgId } }),
    db.journalLine.groupBy({
      by: ['accountId'],
      where: { journalEntry: { orgId, status: 'POSTED' } },
      _sum: { debit: true, credit: true },
    }),
  ]);

  const totals = new Map(lineTotals.map((t) => [t.accountId, { debit: t._sum.debit ?? 0, credit: t._sum.credit ?? 0 }]));

  const items = accounts
    .map((a) => {
      const t = totals.get(a.id) ?? { debit: 0, credit: 0 };
      const isDebitNature = a.type === 'ASSET' || a.type === 'EXPENSE';
      const balance = isDebitNature ? t.debit - t.credit : t.credit - t.debit;
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        subtype: a.subtype,
        isActive: a.isActive,
        isSystem: a.isSystem,
        totalDebit: t.debit,
        totalCredit: t.credit,
        balance,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));

  return { items };
});

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'Account code must be at least 2 characters')
    .max(20, 'Account code is too long')
    .regex(/^[0-9A-Za-z][0-9A-Za-z\-]*$/, 'Code may only contain letters, digits and dashes'),
  name: z.string().trim().min(2, 'Account name is required').max(120),
  type: z.enum(ACCOUNT_TYPES, { message: 'Invalid account type' }),
  subtype: z.string().trim().max(120).optional(),
});

export const POST = route({ permission: 'accounting.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  const existing = await db.account.findFirst({ where: { orgId, code: input.code } });
  if (existing) {
    throw new ApiError(409, 'ACCOUNT_EXISTS', `Account code ${input.code} already exists (${existing.name}).`);
  }

  const account = await db.account.create({
    data: {
      orgId,
      code: input.code,
      name: input.name,
      type: input.type,
      subtype: input.subtype ?? null,
      isActive: true,
      isSystem: false,
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'account.created',
    entityType: 'Account',
    entityId: account.id,
    meta: { code: account.code, name: account.name, type: account.type, subtype: account.subtype },
  });

  return {
    id: account.id,
    code: account.code,
    name: account.name,
    type: account.type,
    subtype: account.subtype,
    isActive: account.isActive,
    isSystem: account.isSystem,
    totalDebit: 0,
    totalCredit: 0,
    balance: 0,
  };
});
