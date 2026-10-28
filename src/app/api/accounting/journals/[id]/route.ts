// Repent Enterprise — journal entry detail (full lines) + reversal.
// Posted entries are immutable; corrections are made exclusively through
// reverseJournal which marks the original REVERSED and posts an inverse entry.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { reverseJournal } from '@/lib/accounting';

export const GET = route({ permission: 'accounting.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;

  const entry = await db.journalEntry.findFirst({
    where: { id, orgId },
    include: {
      creator: { select: { name: true } },
      lines: {
        orderBy: { debit: 'desc' },
        include: { account: { select: { id: true, code: true, name: true, type: true } } },
      },
    },
  });
  if (!entry) throw new ApiError(404, 'NOT_FOUND', 'Journal entry not found.');

  return {
    id: entry.id,
    entryDate: entry.entryDate,
    memo: entry.memo,
    refType: entry.refType,
    refId: entry.refId,
    source: entry.source,
    status: entry.status,
    reversalOfId: entry.reversalOfId,
    reversedByEntryId: entry.reversedByEntryId,
    createdBy: entry.creator?.name ?? null,
    createdAt: entry.createdAt,
    totalDebit: entry.lines.reduce((s, l) => s + l.debit, 0),
    totalCredit: entry.lines.reduce((s, l) => s + l.credit, 0),
    lines: entry.lines.map((l) => ({
      id: l.id,
      accountId: l.account.id,
      accountCode: l.account.code,
      accountName: l.account.name,
      accountType: l.account.type,
      debit: l.debit,
      credit: l.credit,
      memo: l.memo,
    })),
  };
});

const reverseSchema = z.object({
  reason: z.string().trim().min(4, 'A reason is required (min 4 characters)').max(500),
});

export const POST = route({ permission: 'accounting.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(reverseSchema, ctx.body);

  const existing = await db.journalEntry.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Journal entry not found.');
  if (existing.status !== 'POSTED') {
    throw new ApiError(400, 'ALREADY_REVERSED', 'Only POSTED entries can be reversed; this entry is already reversed.');
  }

  const memo = `Reversal of "${existing.memo}" — ${input.reason}`.slice(0, 300);
  const reversalId = await db.$transaction((tx) => reverseJournal(tx, orgId, id, ctx.user.id, memo));

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'journal.reversed',
    entityType: 'JournalEntry',
    entityId: id,
    reason: input.reason,
    meta: { reversalId, originalMemo: existing.memo, reversalMemo: memo },
  });

  return { id: reversalId, reversedEntryId: id, memo };
});
