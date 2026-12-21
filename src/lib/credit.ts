// Repent Enterprise — purchase credits for the PHYSICAL SHOPS (Task 61).
// Developed and Powered by KINGSTECH PLC.
//
// Customers who buy on credit from the physical shops — the full, auditable
// management system in one domain:
//
//   1. CREDIT ACCOUNT (the standing approval): an admin with the
//      wholesale.credit.manage permission sets a customer's creditLimit
//      (pesewas) + creditTermsDays on the Purchase Credits page. A limit > 0
//      IS the approval that credit may be given at all — a cashier can never
//      invent it at the till, only work inside it.
//
//   2. AT THE TILL (the per-sale approval): the cashier records the sale,
//      puts part (or all) of the total on CREDIT, and an ADMIN unlocks it
//      with their own credentials (verifyCreditApprover — email + password,
//      re-verified server-side on every sale). The approval is recorded
//      forever as a CreditApproval row: who approved, for how much, against
//      which sale and invoice, and the due date agreed. The credit portion
//      raises an Invoice in the same INV- series as wholesale (one AR
//      subledger) with that due date; the sale journal posts the credit
//      portion to Accounts Receivable (paymentMethodAccountCode('CREDIT') =
//      AR), so the books stay double-entry honest.
//
//   3. REPAYMENT (recordCreditRepayment): money received from the customer
//      is booked against their OPEN invoices OLDEST-DUE-FIRST (FIFO), rolls
//      each invoice's status forward (UNPAID → PARTIALLY_PAID → PAID), and
//      posts the AR-clearing journal (debit cash/bank/momo, credit AR).
//
//   4. LEDGERS (customerCreditLedger): the Purchase Credits page reads
//      limit / outstanding / available / overdue, aging buckets (current,
//      1–30, 31–60, 61–90, 90+ days past due), open invoices with their
//      origin (POS sale code or wholesale order code), the repayment history
//      and the per-sale approval audit trail — every fulfilment on credit is
//      on the record, retail and wholesale buyers alike.
import { db } from '@/lib/db';
import { verifyPassword } from '@/lib/auth';
import { ApiError } from '@/lib/api';
import { postCustomerPaymentJournal } from '@/lib/accounting';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** Invoice statuses that still owe money (VOID and PAID never do). */
export const OPEN_INVOICE_STATUSES = ['UNPAID', 'PARTIALLY_PAID'] as const;

export type CreditInvoice = {
  id: string;
  number: string;
  status: string;
  total: number;
  amountPaid: number;
  outstanding: number;
  issuedAt: Date;
  dueDate: Date | null;
  saleCode: string | null; // POS credit sale receipt code (retail origin)
  wholesaleOrderCode: string | null; // wholesale origin
};

/** Open invoices for a customer, oldest-issued first (FIFO repayment order). */
export async function openInvoicesFor(orgId: string, customerId: string, tx?: Tx): Promise<CreditInvoice[]> {
  const runner = tx ?? db;
  const rows = await runner.invoice.findMany({
    where: { orgId, customerId, status: { in: OPEN_INVOICE_STATUSES as unknown as string[] } },
    orderBy: [{ issuedAt: 'asc' }, { number: 'asc' }],
    select: {
      id: true, number: true, status: true, total: true, amountPaid: true, issuedAt: true, dueDate: true,
      saleId: true, // the plain historical link (kept for invoices raised before the FK discipline)
      sale: { select: { code: true } },
      wholesaleOrder: { select: { code: true } },
    },
  });
  // The Invoice↔Sale relation resolves through Sale.invoiceId (the unique FK
  // — every sale now sets it at the till). Invoices raised before that
  // discipline carry only the plain saleId string: resolve their receipt
  // codes in one honest fallback lookup so no fulfilment ever loses its origin.
  const orphanSaleIds = [...new Set(rows.filter((r) => !r.sale && r.saleId).map((r) => r.saleId as string))];
  const fallbackSales = orphanSaleIds.length
    ? await runner.sale.findMany({ where: { id: { in: orphanSaleIds } }, select: { id: true, code: true } })
    : [];
  const fallbackBy = new Map(fallbackSales.map((s) => [s.id, s.code]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    total: r.total,
    amountPaid: r.amountPaid,
    outstanding: r.total - r.amountPaid,
    issuedAt: r.issuedAt,
    dueDate: r.dueDate,
    saleCode: r.sale?.code ?? (r.saleId ? fallbackBy.get(r.saleId) ?? null : null),
    wholesaleOrderCode: r.wholesaleOrder?.code ?? null,
  }));
}

/** The money a customer still owes across their open invoices (pesewas). */
export async function customerOutstanding(orgId: string, customerId: string, tx?: Tx): Promise<number> {
  const invoices = await openInvoicesFor(orgId, customerId, tx);
  return invoices.reduce((s, i) => s + i.outstanding, 0);
}

/**
 * Verify the admin who approves a credit sale AT THE TILL: email + password
 * are re-checked server-side on EVERY sale (the cashier never holds a
 * standing credit power), and the approver must carry the credit permission
 * (wholesale.credit.manage) or be a super admin. Returns the approver —
 * the caller records them on the CreditApproval ledger row.
 */
export async function verifyCreditApprover(orgId: string, email: string, password: string) {
  const approver = await db.user.findFirst({
    where: { orgId, email: email.trim().toLowerCase(), isActive: true },
    include: { role: { include: { permissions: true } } },
  });
  if (!approver || !verifyPassword(password, approver.passwordHash)) {
    throw new ApiError(401, 'CREDIT_APPROVAL_INVALID', 'Credit approval failed — check the approver’s email and password.');
  }
  const perms = approver.role?.permissions.map((p) => p.permission) ?? [];
  if (!approver.isSuperAdmin && !perms.includes('wholesale.credit.manage')) {
    throw new ApiError(403, 'CREDIT_APPROVER_FORBIDDEN', `${approver.name} cannot approve credit sales — only an admin with the credit permission can.`);
  }
  return approver;
}

/** Aging bucket for an open invoice's outstanding balance (Ghana is UTC+0). */
function agingBucket(inv: CreditInvoice, now: Date): { key: AgingKey; amount: number } {
  if (!inv.dueDate || inv.dueDate >= now) return { key: 'current', amount: inv.outstanding };
  const days = Math.floor((now.getTime() - inv.dueDate.getTime()) / 86_400_000);
  const key: AgingKey = days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'd90plus';
  return { key, amount: inv.outstanding };
}

export type AgingKey = 'current' | 'd30' | 'd60' | 'd90' | 'd90plus';
export const AGING_LABELS: Record<AgingKey, string> = {
  current: 'Not yet due',
  d30: '1–30 days late',
  d60: '31–60 days late',
  d90: '61–90 days late',
  d90plus: '90+ days late',
};

/** Repayment methods accepted when clearing a customer's credit (journal-mapped). */
export const REPAYMENT_METHODS = ['CASH', 'MOMO', 'BANK', 'CARD'] as const;
export type RepaymentMethod = (typeof REPAYMENT_METHODS)[number];

/**
 * Record a repayment from a credit customer: the money lands as ONE
 * CustomerPayment and is allocated FIFO across their open invoices
 * (oldest-due-first — the classic receivables principle), each invoice's
 * status rolls forward, and the AR-clearing journal posts in the same
 * transaction. Partial repayments are first-class: the FIFO tail simply
 * stays open. Throws honestly (amount must be > 0 and ≤ the outstanding).
 */
export async function recordCreditRepayment(
  orgId: string,
  userId: string,
  input: {
    customerId: string;
    amount: number; // pesewas, > 0
    method: RepaymentMethod;
    reference?: string | null;
    notes?: string | null;
  }
): Promise<{ payment: { id: string; amount: number; applied: { invoiceNumber: string; amount: number; status: string }[] }; invoicesSettled: string[] }> {
  const customer = await db.customer.findFirst({ where: { id: input.customerId, orgId } });
  if (!customer) throw new ApiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');

  const amount = Math.floor(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ApiError(400, 'INVALID_AMOUNT', 'The repayment amount must be greater than zero.');
  }
  if (!REPAYMENT_METHODS.includes(input.method)) {
    throw new ApiError(400, 'METHOD_INVALID', `Repayment method must be one of ${REPAYMENT_METHODS.join(', ')}.`);
  }

  return db.$transaction(async (tx) => {
    const open = await openInvoicesFor(orgId, input.customerId, tx);
    const outstanding = open.reduce((s, i) => s + i.outstanding, 0);
    if (outstanding <= 0) {
      throw new ApiError(409, 'NOTHING_OUTSTANDING', `${customer.name} owes nothing — their credit account is clear.`);
    }
    if (amount > outstanding) {
      throw new ApiError(
        400,
        'OVER_PAYMENT',
        `That is more than ${customer.name} owes (GH₵ ${(outstanding / 100).toFixed(2)} outstanding) — record the exact amount coming in, or settle the balance in person first.`
      );
    }

    const payment = await tx.customerPayment.create({
      data: {
        orgId,
        customerId: input.customerId,
        amount,
        method: input.method,
        reference: input.reference?.trim() || null,
        notes: input.notes?.trim() || null,
        receivedBy: userId,
      },
    });

    // FIFO: oldest-issued open invoice first — the standard receivables rule.
    let left = amount;
    const applied: { invoiceNumber: string; amount: number; status: string }[] = [];
    for (const inv of open) {
      if (left <= 0) break;
      const take = Math.min(left, inv.outstanding);
      const newPaid = inv.amountPaid + take;
      const status = newPaid >= inv.total ? 'PAID' : 'PARTIALLY_PAID';
      await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid: newPaid, status } });
      await tx.customerPaymentAllocation.create({ data: { paymentId: payment.id, invoiceId: inv.id, amount: take } });
      applied.push({ invoiceNumber: inv.number, amount: take, status });
      left -= take;
    }

    await postCustomerPaymentJournal(tx, { orgId, paymentId: payment.id, method: input.method, amount, userId });

    return { payment: { id: payment.id, amount, applied }, invoicesSettled: applied.filter((a) => a.status === 'PAID').map((a) => a.invoiceNumber) };
  });
}

/** The full Purchase-Credits view of ONE customer (their ledger page). */
export async function customerCreditLedger(orgId: string, customerId: string) {
  const customer = await db.customer.findFirst({
    where: { id: customerId, orgId },
    select: {
      id: true, code: true, name: true, phone: true, type: true, businessName: true,
      creditLimit: true, creditTermsDays: true, isActive: true,
    },
  });
  if (!customer) throw new ApiError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');

  const [openInvoices, recentPayments, approvals] = await Promise.all([
    openInvoicesFor(orgId, customerId),
    db.customerPayment.findMany({
      where: { orgId, customerId },
      orderBy: { receivedAt: 'desc' },
      take: 25,
      select: {
        id: true, amount: true, method: true, reference: true, notes: true, receivedAt: true,
        receiver: { select: { name: true } },
        allocations: { select: { amount: true, invoice: { select: { number: true } } } },
      },
    }),
    db.creditApproval.findMany({
      where: { orgId, customerId },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: {
        id: true, amount: true, dueDate: true, note: true, createdAt: true,
        approver: { select: { name: true } },
        saleId: true, invoiceId: true,
      },
    }),
  ]);

  // The invoice rows the approvals point at (kept as plain ids on the ledger).
  const invoiceIds = [...new Set(approvals.map((a) => a.invoiceId).filter((v): v is string => !!v))];
  const approvalInvoices = invoiceIds.length
    ? await db.invoice.findMany({
        where: { id: { in: invoiceIds } },
        select: { id: true, number: true, saleId: true, sale: { select: { code: true } } },
      })
    : [];
  const invoiceById = new Map(approvalInvoices.map((i) => [i.id, i]));
  // Same fallback discipline as openInvoicesFor: approvals whose invoice predates
  // the Sale.invoiceId FK still resolve their receipt code via the plain link.
  const orphanIds = [...new Set(approvalInvoices.filter((i) => !i.sale && i.saleId).map((i) => i.saleId as string))];
  const orphanSales = orphanIds.length
    ? await db.sale.findMany({ where: { id: { in: orphanIds } }, select: { id: true, code: true } })
    : [];
  const orphanSaleBy = new Map(orphanSales.map((s) => [s.id, s.code]));
  const saleByInvoice = new Map(
    approvalInvoices.map((i) => [i.id, i.sale?.code ?? (i.saleId ? orphanSaleBy.get(i.saleId) ?? null : null)])
  );

  const now = new Date();
  const outstanding = openInvoices.reduce((s, i) => s + i.outstanding, 0);
  const overdue = openInvoices.reduce((s, i) => {
    const b = agingBucket(i, now);
    return b.key === 'current' ? s : s + b.amount;
  }, 0);
  const aging: Record<AgingKey, number> = { current: 0, d30: 0, d60: 0, d90: 0, d90plus: 0 };
  for (const inv of openInvoices) {
    aging[agingBucket(inv, now).key] += inv.outstanding;
  }

  return {
    customer,
    creditLimit: customer.creditLimit,
    creditTermsDays: customer.creditTermsDays,
    outstanding,
    available: Math.max(0, customer.creditLimit - outstanding),
    overdue,
    aging,
    openInvoices,
    payments: recentPayments,
    approvals: approvals.map((a) => ({
      id: a.id,
      amount: a.amount,
      dueDate: a.dueDate,
      note: a.note,
      createdAt: a.createdAt,
      approverName: a.approver.name,
      invoiceNumber: a.invoiceId ? invoiceById.get(a.invoiceId)?.number ?? null : null,
      saleCode: a.invoiceId ? saleByInvoice.get(a.invoiceId) ?? null : null,
    })),
  };
}
