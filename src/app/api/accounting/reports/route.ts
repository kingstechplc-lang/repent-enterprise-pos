// Repent Enterprise — accounting reports: trial balance, profit & loss, general ledger.
// All figures derive from POSTED journal lines only (reversed originals are
// excluded; their inverse entries remain, so net effects always cancel out).
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';

function parseDate(v: string | null, endOfDay = false): Date | null {
  if (!v) return null;
  const iso = v.length === 10 ? `${v}T${endOfDay ? '23:59:59.999' : '00:00:00'}` : v;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function isDebitNature(type: string): boolean {
  return type === 'ASSET' || type === 'EXPENSE';
}

export const GET = route({ permission: 'accounting.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const type = sp.get('type') ?? 'trial_balance';

  // ------------------------------ Trial Balance ------------------------------
  if (type === 'trial_balance') {
    const [accounts, lineTotals] = await Promise.all([
      db.account.findMany({ where: { orgId } }),
      db.journalLine.groupBy({
        by: ['accountId'],
        where: { journalEntry: { orgId, status: 'POSTED' } },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const totals = new Map(lineTotals.map((t) => [t.accountId, { debit: t._sum.debit ?? 0, credit: t._sum.credit ?? 0 }]));

    const rows = accounts
      .map((a) => {
        const t = totals.get(a.id) ?? { debit: 0, credit: 0 };
        const net = t.debit - t.credit;
        return {
          id: a.id,
          code: a.code,
          name: a.name,
          type: a.type,
          totalDebit: t.debit,
          totalCredit: t.credit,
          debit: Math.max(0, net),
          credit: Math.max(0, -net),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));

    const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
    const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
    return {
      type: 'trial_balance',
      rows,
      totalDebit,
      totalCredit,
      balanced: totalDebit === totalCredit,
    };
  }

  // ------------------------------ Profit & Loss ------------------------------
  if (type === 'profit_loss') {
    const now = new Date();
    const from = parseDate(sp.get('from')) ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const to = parseDate(sp.get('to'), true) ?? now;

    const periodFilter: Prisma.JournalEntryWhereInput = { orgId, status: 'POSTED', entryDate: { gte: from, lte: to } };

    const [accounts, lineTotals] = await Promise.all([
      db.account.findMany({ where: { orgId, type: { in: ['REVENUE', 'EXPENSE'] } } }),
      db.journalLine.groupBy({
        by: ['accountId'],
        where: { journalEntry: periodFilter },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const totals = new Map(lineTotals.map((t) => [t.accountId, { debit: t._sum.debit ?? 0, credit: t._sum.credit ?? 0 }]));

    const revenue = accounts
      .filter((a) => a.type === 'REVENUE')
      .map((a) => {
        const t = totals.get(a.id) ?? { debit: 0, credit: 0 };
        return { id: a.id, code: a.code, name: a.name, amount: t.credit - t.debit, hasActivity: t.debit !== 0 || t.credit !== 0 };
      })
      .filter((r) => r.hasActivity)
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));

    const expenses = accounts
      .filter((a) => a.type === 'EXPENSE')
      .map((a) => {
        const t = totals.get(a.id) ?? { debit: 0, credit: 0 };
        return { id: a.id, code: a.code, name: a.name, amount: t.debit - t.credit, hasActivity: t.debit !== 0 || t.credit !== 0 };
      })
      .filter((r) => r.hasActivity)
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));

    const totalRevenue = revenue.reduce((s, r) => s + r.amount, 0);
    const totalExpenses = expenses.reduce((s, r) => s + r.amount, 0);
    const cogs = expenses.find((e) => e.code === '5000')?.amount ?? 0;

    return {
      type: 'profit_loss',
      from,
      to,
      revenue,
      expenses,
      totalRevenue,
      totalExpenses,
      grossProfit: totalRevenue - cogs,
      netProfit: totalRevenue - totalExpenses,
      note: 'Cost of Goods Sold (account 5000) is an expense account, so net profit is already stated after COGS.',
    };
  }

  // ------------------------------ General Ledger -----------------------------
  if (type === 'general_ledger') {
    const accountId = sp.get('accountId');
    if (!accountId) throw new ApiError(400, 'ACCOUNT_REQUIRED', 'Select an account to view its ledger.');

    const account = await db.account.findFirst({ where: { id: accountId, orgId } });
    if (!account) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');

    const from = parseDate(sp.get('from'));
    const to = parseDate(sp.get('to'), true);

    const periodEntry: Prisma.JournalEntryWhereInput = {
      orgId,
      status: 'POSTED',
      ...(from || to ? { entryDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    };
    const openingEntry: Prisma.JournalEntryWhereInput = {
      orgId,
      status: 'POSTED',
      ...(from ? { entryDate: { lt: from } } : {}),
    };

    const [openingAgg, lines] = await Promise.all([
      db.journalLine.aggregate({
        where: { accountId, journalEntry: openingEntry },
        _sum: { debit: true, credit: true },
      }),
      db.journalLine.findMany({
        where: { accountId, journalEntry: periodEntry },
        include: {
          journalEntry: {
            select: { id: true, entryDate: true, memo: true, refType: true, source: true, status: true, creator: { select: { name: true } } },
          },
        },
        orderBy: [{ journalEntry: { entryDate: 'asc' } }, { journalEntry: { createdAt: 'asc' } }],
      }),
    ]);

    const sign = (debit: number, credit: number) => (isDebitNature(account.type) ? debit - credit : credit - debit);
    const openingBalance = sign(openingAgg._sum.debit ?? 0, openingAgg._sum.credit ?? 0);

    let running = openingBalance;
    const rows = lines.map((l) => {
      running += sign(l.debit, l.credit);
      return {
        id: l.id,
        entryId: l.journalEntry.id,
        entryDate: l.journalEntry.entryDate,
        memo: l.memo ?? l.journalEntry.memo,
        refType: l.journalEntry.refType,
        source: l.journalEntry.source,
        status: l.journalEntry.status,
        createdBy: l.journalEntry.creator?.name ?? null,
        debit: l.debit,
        credit: l.credit,
        balance: running,
      };
    });

    return {
      type: 'general_ledger',
      account: { id: account.id, code: account.code, name: account.name, type: account.type },
      from,
      to,
      openingBalance,
      closingBalance: running,
      rows,
    };
  }

  throw new ApiError(400, 'UNKNOWN_REPORT', 'Unknown report type. Use trial_balance, profit_loss or general_ledger.');
});
