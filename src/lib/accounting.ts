// Repent Enterprise — double-entry accounting service.
// Every posted journal balances: total debits === total credits. Entries are
// immutable; corrections use reversal entries. Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { ApiError } from '@/lib/api';
import { ACC } from '@/lib/types';

type Tx = Prisma.TransactionClient;

export interface JournalLineInput {
  accountCode?: string;
  accountId?: string;
  debit?: number;
  credit?: number;
  memo?: string;
}

export async function getAccountByCode(tx: Tx, orgId: string, code: string) {
  const account = await tx.account.findFirst({ where: { orgId, code } });
  if (!account) throw new ApiError(500, 'ACCOUNT_MISSING', `Chart of account ${code} is missing. Re-run setup or contact an administrator.`);
  return account;
}

/**
 * Posts a balanced journal entry. Throws when debits !== credits.
 * Returns the created entry id.
 */
export async function postJournal(
  tx: Tx,
  p: {
    orgId: string;
    entryDate?: Date;
    memo: string;
    refType?: string;
    refId?: string;
    source?: string;
    createdBy?: string | null;
    lines: JournalLineInput[];
  }
): Promise<string> {
  const resolved: { accountId: string; accountCode: string; debit: number; credit: number; memo?: string }[] = [];
  for (const l of p.lines) {
    if (!l.accountId && !l.accountCode) throw new ApiError(500, 'JOURNAL_INVALID', 'Journal line missing account.');
    let accountId = l.accountId;
    let accountCode = l.accountCode ?? '';
    if (!accountId) {
      const acc = await getAccountByCode(tx, p.orgId, l.accountCode!);
      accountId = acc.id;
      accountCode = acc.code;
    }
    const debit = Math.round(l.debit ?? 0);
    const credit = Math.round(l.credit ?? 0);
    if (debit < 0 || credit < 0) throw new ApiError(500, 'JOURNAL_INVALID', 'Journal amounts cannot be negative.');
    if (debit === 0 && credit === 0) continue;
    resolved.push({ accountId: accountId!, accountCode, debit, credit, memo: l.memo });
  }
  const totalDebit = resolved.reduce((s, l) => s + l.debit, 0);
  const totalCredit = resolved.reduce((s, l) => s + l.credit, 0);
  if (totalDebit !== totalCredit) {
    throw new ApiError(500, 'JOURNAL_UNBALANCED', `Journal not balanced: debit ${totalDebit} vs credit ${totalCredit}.`);
  }
  if (resolved.length === 0) return '';
  const entry = await tx.journalEntry.create({
    data: {
      orgId: p.orgId,
      entryDate: p.entryDate ?? new Date(),
      memo: p.memo,
      refType: p.refType,
      refId: p.refId,
      source: p.source ?? 'SYSTEM',
      createdBy: p.createdBy ?? undefined,
      lines: { create: resolved.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo })) },
    },
  });
  return entry.id;
}

/** Creates an inverse of a posted entry and marks the original REVERSED. */
export async function reverseJournal(tx: Tx, orgId: string, entryId: string, createdBy?: string | null, memo?: string): Promise<string> {
  const entry = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: true } });
  if (!entry) throw new ApiError(404, 'NOT_FOUND', 'Journal entry not found.');
  if (entry.status === 'REVERSED') throw new ApiError(400, 'ALREADY_REVERSED', 'Entry already reversed.');
  const newId = await postJournal(tx, {
    orgId,
    entryDate: new Date(),
    memo: memo ?? `Reversal: ${entry.memo}`,
    refType: entry.refType ?? undefined,
    refId: entry.refId ?? undefined,
    source: 'REVERSAL',
    createdBy: createdBy ?? undefined,
    lines: entry.lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit, memo: l.memo ?? undefined })),
  });
  await tx.journalEntry.update({ where: { id: entryId }, data: { status: 'REVERSED', reversedByEntryId: newId } });
  return newId;
}

// ---------- Domain-specific posting helpers (consistent treatment) ----------

export interface SalePaymentPosting {
  method: string; // CASH | CARD | MOMO | BANK | CREDIT | LOYALTY
  amount: number; // applied amount (minor units)
}

/** Map a payment method to its clearing/settlement account code. */
export async function paymentMethodAccountCode(tx: Tx, orgId: string, method: string): Promise<string> {
  if (method === 'CREDIT') return ACC.AR;
  if (method === 'LOYALTY') return ACC.LOYALTY_LIABILITY;
  const pm = await tx.paymentMethod.findFirst({ where: { orgId, type: method, isActive: true }, orderBy: { sortOrder: 'asc' } });
  if (pm?.accountId) {
    const acc = await tx.account.findUnique({ where: { id: pm.accountId } });
    if (acc) return acc.code;
  }
  switch (method) {
    case 'CASH': return ACC.CASH;
    case 'CARD': return ACC.CARD_CLEARING;
    case 'MOMO': return ACC.MOMO_CLEARING;
    case 'BANK': return ACC.BANK;
    default: return ACC.CASH;
  }
}

export async function postSaleJournal(
  tx: Tx,
  p: {
    orgId: string;
    saleId: string;
    saleCode: string;
    userId?: string | null;
    payments: SalePaymentPosting[];
    total: number;
    taxTotal: number;
    costTotal: number;
  }
): Promise<string> {
  const lines: JournalLineInput[] = [];
  for (const pay of p.payments) {
    if (pay.amount <= 0) continue;
    const code = await paymentMethodAccountCode(tx, p.orgId, pay.method);
    lines.push({ accountCode: code, debit: pay.amount, memo: `Sale ${p.saleCode} (${pay.method})` });
  }
  const revenue = p.total - p.taxTotal;
  if (revenue > 0) lines.push({ accountCode: ACC.SALES_REVENUE, credit: revenue, memo: `Sale ${p.saleCode}` });
  if (p.taxTotal > 0) lines.push({ accountCode: ACC.TAX_PAYABLE, credit: p.taxTotal, memo: `Tax on ${p.saleCode}` });
  if (p.costTotal > 0) {
    lines.push({ accountCode: ACC.COGS, debit: p.costTotal, memo: `COGS ${p.saleCode}` });
    lines.push({ accountCode: ACC.INVENTORY, credit: p.costTotal, memo: `Stock out ${p.saleCode}` });
  }
  if (lines.length === 0) return '';
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `POS sale ${p.saleCode}`,
    refType: 'Sale',
    refId: p.saleId,
    createdBy: p.userId,
    lines,
  });
}

export async function postReturnJournal(
  tx: Tx,
  p: {
    orgId: string;
    returnId: string;
    returnCode: string;
    userId?: string | null;
    refundMethod: string;
    refundTotal: number;
    taxPortion: number;
    restockCost: number;
    damagedCost: number;
  }
): Promise<string> {
  const lines: JournalLineInput[] = [];
  const revenue = p.refundTotal - p.taxPortion;
  if (revenue > 0) lines.push({ accountCode: ACC.SALES_RETURNS, debit: revenue, memo: `Return ${p.returnCode}` });
  if (p.taxPortion > 0) lines.push({ accountCode: ACC.TAX_PAYABLE, debit: p.taxPortion, memo: `Tax reversal ${p.returnCode}` });
  if (p.refundTotal > 0) {
    const code = p.refundMethod === 'CREDIT_NOTE' ? ACC.AR : await paymentMethodAccountCode(tx, p.orgId, p.refundMethod === 'ORIGINAL_METHOD' ? 'CASH' : p.refundMethod);
    lines.push({ accountCode: code, credit: p.refundTotal, memo: `Refund ${p.returnCode}` });
  }
  if (p.restockCost > 0) {
    lines.push({ accountCode: ACC.INVENTORY, debit: p.restockCost, memo: `Restock ${p.returnCode}` });
    lines.push({ accountCode: ACC.COGS, credit: p.restockCost, memo: `COGS reversal ${p.returnCode}` });
  }
  if (p.damagedCost > 0) {
    lines.push({ accountCode: ACC.WRITE_OFF, debit: p.damagedCost, memo: `Damaged return ${p.returnCode}` });
    lines.push({ accountCode: ACC.COGS, credit: p.damagedCost, memo: `COGS reversal (damage) ${p.returnCode}` });
  }
  if (lines.length === 0) return '';
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Sale return ${p.returnCode}`,
    refType: 'SaleReturn',
    refId: p.returnId,
    createdBy: p.userId,
    lines,
  });
}

export async function postGoodsReceiptJournal(tx: Tx, p: { orgId: string; grId: string; grCode: string; total: number; userId?: string | null }): Promise<string> {
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Goods received ${p.grCode}`,
    refType: 'GoodsReceipt',
    refId: p.grId,
    createdBy: p.userId,
    lines: [
      { accountCode: ACC.INVENTORY, debit: p.total, memo: `GR ${p.grCode}` },
      { accountCode: ACC.AP, credit: p.total, memo: `Supplier payable ${p.grCode}` },
    ],
  });
}

export async function postSupplierPaymentJournal(tx: Tx, p: { orgId: string; paymentId: string; method: string; amount: number; reference?: string; userId?: string | null }): Promise<string> {
  const creditCode = p.method === 'BANK' ? ACC.BANK : p.method === 'MOMO' ? ACC.MOMO_CLEARING : ACC.CASH;
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Supplier payment${p.reference ? ` ref ${p.reference}` : ''}`,
    refType: 'SupplierPayment',
    refId: p.paymentId,
    createdBy: p.userId,
    lines: [
      { accountCode: ACC.AP, debit: p.amount, memo: 'Settle payable' },
      { accountCode: creditCode, credit: p.amount, memo: 'Payment out' },
    ],
  });
}

export async function postExpensePaidJournal(tx: Tx, p: { orgId: string; expenseId: string; expenseAccountId?: string | null; amount: number; method: string; userId?: string | null }): Promise<string> {
  const creditCode = p.method === 'BANK' ? ACC.BANK : p.method === 'MOMO' ? ACC.MOMO_CLEARING : ACC.CASH;
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Expense payment`,
    refType: 'Expense',
    refId: p.expenseId,
    createdBy: p.userId,
    lines: [
      { accountId: p.expenseAccountId ?? undefined, accountCode: p.expenseAccountId ? undefined : '6900', debit: p.amount, memo: 'Expense' },
      { accountCode: creditCode, credit: p.amount, memo: 'Payment out' },
    ],
  });
}

export async function postCustomerPaymentJournal(tx: Tx, p: { orgId: string; paymentId: string; method: string; amount: number; userId?: string | null }): Promise<string> {
  const debitCode = p.method === 'BANK' ? ACC.BANK : p.method === 'MOMO' ? ACC.MOMO_CLEARING : ACC.CASH;
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Customer payment received`,
    refType: 'CustomerPayment',
    refId: p.paymentId,
    createdBy: p.userId,
    lines: [
      { accountCode: debitCode, debit: p.amount, memo: 'Receipt' },
      { accountCode: ACC.AR, credit: p.amount, memo: 'Settle receivable' },
    ],
  });
}

export async function postInvoiceJournal(tx: Tx, p: { orgId: string; invoiceId: string; number: string; total: number; taxTotal: number; userId?: string | null }): Promise<string> {
  const revenue = p.total - p.taxTotal;
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Invoice ${p.number} (credit)`,
    refType: 'Invoice',
    refId: p.invoiceId,
    createdBy: p.userId,
    lines: [
      { accountCode: ACC.AR, debit: p.total, memo: `Invoice ${p.number}` },
      { accountCode: ACC.SALES_REVENUE, credit: revenue, memo: `Revenue ${p.number}` },
      ...(p.taxTotal > 0 ? [{ accountCode: ACC.TAX_PAYABLE, credit: p.taxTotal, memo: `Tax ${p.number}` }] : []),
    ],
  });
}

export async function postLoyaltyEarnJournal(tx: Tx, p: { orgId: string; saleId: string; pointsValueMinor: number; userId?: string | null }): Promise<string> {
  if (p.pointsValueMinor <= 0) return '';
  return postJournal(tx, {
    orgId: p.orgId,
    memo: `Loyalty points earned on sale`,
    refType: 'Loyalty',
    refId: p.saleId,
    createdBy: p.userId,
    lines: [
      { accountCode: ACC.LOYALTY_EXPENSE, debit: p.pointsValueMinor, memo: 'Points issued' },
      { accountCode: ACC.LOYALTY_LIABILITY, credit: p.pointsValueMinor, memo: 'Points liability' },
    ],
  });
}
