// Repent Enterprise — credit repayments (Task 61). Developed and Powered by
// KINGSTECH PLC.
//
// POST — record money a credit customer paid BACK: booked as one
// CustomerPayment, allocated FIFO across their open invoices (oldest-due
// first), invoice statuses roll forward, and the AR-clearing journal posts in
// the same transaction. Retail POS credit and wholesale share this ledger.
// GET — the recent repayment feed for the Purchase Credits page (who paid,
// how, against which invoices).
import { z } from 'zod';
import { after } from 'next/server';
import { route, validate, pagination, listResponse, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { recordCreditRepayment, REPAYMENT_METHODS } from '@/lib/credit';
import { queuePaymentConfirmation } from '@/lib/comms/events';

const postSchema = z.object({
  customerId: z.string().min(1),
  amount: z.number().int().positive().max(1_000_000_000),
  method: z.enum(REPAYMENT_METHODS),
  reference: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(300).nullish(),
});

export const POST = route({ permission: 'wholesale.invoices.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(postSchema, ctx.body);

  const result = await recordCreditRepayment(orgId, ctx.user.id, {
    customerId: input.customerId,
    amount: input.amount,
    method: input.method,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'credit.repayment',
    entityType: 'Customer',
    entityId: input.customerId,
    meta: {
      paymentId: result.payment.id,
      amount: input.amount,
      method: input.method,
      applied: result.payment.applied,
      invoicesSettled: result.invoicesSettled,
    },
  });

  // Task 81 — the customer's payment confirmation (SMS/email per the admin's
  // automation config) is enqueued post-commit; never blocks the response.
  after(() => queuePaymentConfirmation(orgId, result.payment.id));

  return {
    ok: true,
    message: result.invoicesSettled.length > 0
      ? `Repayment booked — ${result.invoicesSettled.join(', ')} settled in full.`
      : 'Repayment booked against the oldest open invoices.',
    ...result,
  };
});

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);

  const where = { orgId };
  const [rows, total] = await Promise.all([
    db.customerPayment.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      take,
      skip,
      include: {
        customer: { select: { id: true, name: true, code: true, type: true } },
        receiver: { select: { name: true } },
        allocations: { select: { amount: true, invoice: { select: { number: true } } } },
      },
    }),
    db.customerPayment.count({ where }),
  ]);

  return listResponse(
    rows.map((p) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      reference: p.reference,
      notes: p.notes,
      receivedAt: p.receivedAt,
      customer: p.customer,
      receivedByName: p.receiver?.name ?? null,
      allocations: p.allocations.map((a) => ({ amount: a.amount, invoiceNumber: a.invoice.number })),
    })),
    total,
    page,
    pageSize
  );
});
