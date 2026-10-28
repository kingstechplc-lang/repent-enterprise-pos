// Repent Enterprise — journal register + manual journal entries.
// Entries posted by sales/returns/GR/payments/loyalty flows are viewed here;
// accountants can additionally post manual entries (always balanced) and, via
// the [id] route, reverse posted entries. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { postJournal } from '@/lib/accounting';
import { JOURNAL_STATUS } from '@/lib/types';
import { Prisma } from '@prisma/client';

function parseDate(v: string | null, endOfDay = false): Date | undefined {
  if (!v) return undefined;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? undefined : d;
}

const querySchema = z.object({
  status: z.enum(JOURNAL_STATUS).optional(),
  dateFrom: z.string().min(4).optional(),
  dateTo: z.string().min(4).optional(),
});

export const GET = route({ permission: 'accounting.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const input = validate(querySchema, {
    status: sp.get('status') ?? undefined,
    dateFrom: sp.get('dateFrom') ?? undefined,
    dateTo: sp.get('dateTo') ?? undefined,
  });
  const q = sp.get('q')?.trim() || null;
  const accountId = sp.get('accountId') || null;
  const { page, pageSize, take, skip } = pagination(sp);

  const from = parseDate(input.dateFrom ?? null);
  const to = parseDate(input.dateTo ?? null, true);

  const where: Prisma.JournalEntryWhereInput = {
    orgId,
    ...(input.status ? { status: input.status } : {}),
    ...(accountId ? { lines: { some: { accountId } } } : {}),
    ...(from || to ? { entryDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    ...(q ? { OR: [{ memo: { contains: q, mode: 'insensitive' } }, { refType: { contains: q, mode: 'insensitive' } }] } : {}),
  };

  const [total, entries] = await Promise.all([
    db.journalEntry.count({ where }),
    db.journalEntry.findMany({
      where,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      take,
      skip,
      include: {
        creator: { select: { name: true } },
        lines: { select: { debit: true, credit: true } },
      },
    }),
  ]);

  const items = entries.map((e) => ({
    id: e.id,
    entryDate: e.entryDate,
    memo: e.memo,
    refType: e.refType,
    refId: e.refId,
    source: e.source,
    status: e.status,
    totalDebit: e.lines.reduce((s, l) => s + l.debit, 0),
    totalCredit: e.lines.reduce((s, l) => s + l.credit, 0),
    lineCount: e.lines.length,
    createdBy: e.creator?.name ?? null,
  }));

  return listResponse(items, total, page, pageSize);
});

const lineSchema = z
  .object({
    accountId: z.string().min(1).optional(),
    accountCode: z.string().trim().min(1).optional(),
    debit: z.number().int().min(0).optional(),
    credit: z.number().int().min(0).optional(),
    memo: z.string().trim().max(300).optional(),
  })
  .refine((l) => !!l.accountId || !!l.accountCode, { message: 'Each line must reference an account.' });

const createSchema = z.object({
  entryDate: z.coerce.date(),
  memo: z.string().trim().min(3, 'A memo is required').max(300),
  lines: z.array(lineSchema).min(2, 'A journal entry needs at least 2 lines.'),
});

export const POST = route({ permission: 'accounting.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  // Resolve every line to an account in this org before posting.
  const resolved: { accountId: string; accountCode: string; debit: number; credit: number; memo?: string }[] = [];
  for (const [i, l] of input.lines.entries()) {
    const account = l.accountId
      ? await db.account.findFirst({ where: { id: l.accountId, orgId } })
      : await db.account.findFirst({ where: { code: l.accountCode!, orgId } });
    if (!account) {
      throw new ApiError(400, 'INVALID_ACCOUNT', `Line ${i + 1}: account not found in your chart of accounts.`);
    }
    if (!account.isActive) {
      throw new ApiError(400, 'ACCOUNT_INACTIVE', `Line ${i + 1}: account ${account.code} — ${account.name} is inactive.`);
    }
    const debit = Math.round(l.debit ?? 0);
    const credit = Math.round(l.credit ?? 0);
    if (debit > 0 && credit > 0) {
      throw new ApiError(400, 'INVALID_LINE', `Line ${i + 1}: enter either a debit or a credit, not both.`);
    }
    resolved.push({ accountId: account.id, accountCode: account.code, debit, credit, memo: l.memo });
  }

  const totalDebit = resolved.reduce((s, l) => s + l.debit, 0);
  const totalCredit = resolved.reduce((s, l) => s + l.credit, 0);
  if (totalDebit === 0) {
    throw new ApiError(400, 'EMPTY_ENTRY', 'The entry has no amounts. Enter a debit and credit on the lines.');
  }
  if (totalDebit !== totalCredit) {
    throw new ApiError(400, 'UNBALANCED', `Entry is not balanced: total debits ${totalDebit} vs total credits ${totalCredit}.`, {
      totalDebit,
      totalCredit,
    });
  }

  const entryId = await db.$transaction(async (tx) =>
    postJournal(tx, {
      orgId,
      entryDate: input.entryDate,
      memo: input.memo,
      refType: 'Manual',
      source: 'MANUAL',
      createdBy: ctx.user.id,
      lines: resolved.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo })),
    })
  );

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'journal.manual_posted',
    entityType: 'JournalEntry',
    entityId: entryId,
    meta: { memo: input.memo, totalDebit, lineCount: resolved.length, entryDate: input.entryDate.toISOString() },
  });

  return { id: entryId, totalDebit, totalCredit };
});
