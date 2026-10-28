// Repent Enterprise — loyalty accounts: paginated member list with tiers and
// manual point adjustments (audited + journaled against loyalty liability).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, pagination, listResponse, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { postJournal } from '@/lib/accounting';
import { ACC } from '@/lib/types';

function tierOf(points: number): 'Bronze' | 'Silver' | 'Gold' {
  if (points >= 5000) return 'Gold';
  if (points >= 1000) return 'Silver';
  return 'Bronze';
}

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';

  const where = {
    customer: {
      orgId,
      ...(q ? { OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { code: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ] } : {}),
    },
  };

  const [total, accounts] = await Promise.all([
    db.loyaltyAccount.count({ where }),
    db.loyaltyAccount.findMany({
      where,
      orderBy: { pointsBalance: 'desc' },
      skip,
      take,
      include: { customer: { select: { id: true, code: true, name: true, phone: true, type: true, isActive: true } } },
    }),
  ]);

  const items = accounts.map((a) => ({
    id: a.id,
    customerId: a.customer.id,
    code: a.customer.code,
    name: a.customer.name,
    phone: a.customer.phone,
    customerType: a.customer.type,
    isActive: a.customer.isActive,
    pointsBalance: a.pointsBalance,
    tier: tierOf(a.pointsBalance),
  }));
  return listResponse(items, total, page, pageSize);
});

const adjustSchema = z.object({
  customerId: z.string().trim().min(1, 'Customer is required'),
  points: z.number().int().refine((v) => v !== 0, 'Points must be a non-zero amount (use + to add, − to deduct)')
    .refine((v) => Math.abs(v) <= 10_000_000, 'Adjustment too large'),
  reason: z.string().trim().min(5, 'A reason is required (minimum 5 characters)').max(500),
});

export const POST = route({ permission: 'loyalty.manage' }, async (ctx) => {
  const input = validate(adjustSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const result = await db.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, orgId },
      include: { loyaltyAccount: true },
    });
    if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

    const currentBalance = customer.loyaltyAccount?.pointsBalance ?? 0;
    const newBalance = currentBalance + input.points;
    if (newBalance < 0) {
      throw new ApiError(400, 'INSUFFICIENT_POINTS', `Adjustment would take the balance below zero (current: ${currentBalance} points).`);
    }

    const account = await tx.loyaltyAccount.upsert({
      where: { customerId: customer.id },
      create: { customerId: customer.id, pointsBalance: input.points },
      update: { pointsBalance: { increment: input.points } },
    });

    const transaction = await tx.loyaltyTransaction.create({
      data: {
        accountId: account.id,
        type: 'ADJUST',
        points: input.points,
        note: input.reason,
        createdBy: ctx.user.id,
      },
    });

    // Journal the points value against the loyalty liability account.
    const setting = await tx.setting.findUnique({ where: { orgId_key: { orgId, key: 'loyalty' } } });
    let pointValueMinor = 5;
    if (setting) {
      try {
        const parsed = JSON.parse(setting.value);
        if (Number.isFinite(parsed?.pointValueMinor)) pointValueMinor = Number(parsed.pointValueMinor);
      } catch {
        /* fall back to default */
      }
    }
    const valueMinor = Math.abs(input.points) * pointValueMinor;
    let journalId: string | null = null;
    if (valueMinor > 0) {
      journalId = await postJournal(tx, {
        orgId,
        memo: `Loyalty adjustment ${input.points > 0 ? '+' : ''}${input.points} pts (${customer.name}) — ${input.reason}`.slice(0, 200),
        refType: 'LoyaltyAdjustment',
        refId: transaction.id,
        createdBy: ctx.user.id,
        lines: input.points > 0
          ? [
              { accountCode: ACC.LOYALTY_EXPENSE, debit: valueMinor, memo: 'Points issued (manual adjustment)' },
              { accountCode: ACC.LOYALTY_LIABILITY, credit: valueMinor, memo: 'Points liability' },
            ]
          : [
              { accountCode: ACC.LOYALTY_LIABILITY, debit: valueMinor, memo: 'Points reversed (manual adjustment)' },
              { accountCode: ACC.LOYALTY_EXPENSE, credit: valueMinor, memo: 'Points liability released' },
            ],
      });
    }

    return { customer, account, transaction, currentBalance, newBalance, journalId, pointValueMinor };
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'loyalty.adjusted',
    entityType: 'LoyaltyAccount',
    entityId: result.account.id,
    meta: {
      customerId: result.customer.id,
      customerName: result.customer.name,
      points: input.points,
      reason: input.reason,
      oldBalance: result.currentBalance,
      newBalance: result.newBalance,
      journalId: result.journalId,
    },
  });

  return {
    accountId: result.account.id,
    pointsBalance: result.newBalance,
    tier: tierOf(result.newBalance),
    transaction: {
      id: result.transaction.id,
      type: result.transaction.type,
      points: result.transaction.points,
      note: result.transaction.note,
      createdAt: result.transaction.createdAt,
    },
    journalPosted: !!result.journalId,
  };
});
