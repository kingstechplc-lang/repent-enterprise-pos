// Repent Enterprise — customer payments: receipt recording with FIFO invoice
// allocation, AR-clearing journals, and duplicate guard. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { after } from 'next/server';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { postCustomerPaymentJournal } from '@/lib/accounting';
import { queuePaymentConfirmation } from '@/lib/comms/events';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** Applies an allocation to an invoice: amountPaid roll-forward + status transition. */
async function applyAllocationToInvoice(tx: Tx, invoiceId: string, amount: number) {
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) throw new ApiError(400, 'INVOICE_INVALID', 'Invoice not found.');
  if (invoice.status === 'VOID') throw new ApiError(400, 'INVOICE_INVALID', `Invoice ${invoice.number} is void.`);
  const newPaid = invoice.amountPaid + amount;
  if (newPaid > invoice.total) {
    throw new ApiError(400, 'OVER_ALLOCATION', `Allocation exceeds the outstanding balance of invoice ${invoice.number} (GH₵ ${((invoice.total - invoice.amountPaid) / 100).toFixed(2)} remaining).`);
  }
  const newStatus: string = newPaid >= invoice.total ? 'PAID' : newPaid > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
  await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: newPaid, status: newStatus } });
  return { invoice, newPaid, newStatus };
}

/** Recomputes paymentStatus for the orders linked to affected invoices; auto-completes fully paid orders. */
async function syncOrdersAfterPayment(tx: Tx, orderIds: string[], userId: string) {
  const completed: string[] = [];
  for (const orderId of orderIds) {
    const order = await tx.wholesaleOrder.findUnique({ where: { id: orderId }, include: { invoices: true } });
    if (!order) continue;
    const paid = order.invoices.reduce((s, i) => s + i.amountPaid, 0);
    const paymentStatus = paid >= order.total ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID';
    const data: Record<string, unknown> = { paymentStatus };
    if (order.status === 'INVOICED' && paid >= order.total && order.invoices.every((i) => i.amountPaid >= i.total)) {
      data.status = 'COMPLETED';
      completed.push(order.code);
      await tx.wholesaleOrderEvent.create({
        data: { orderId, fromStatus: 'INVOICED', toStatus: 'COMPLETED', userId, note: 'Invoice settled in full — order completed' },
      });
    }
    await tx.wholesaleOrder.update({ where: { id: orderId }, data });
  }
  return completed;
}

// ---------- GET: payments with allocations ----------

export const GET = route({ permission: 'wholesale.invoices.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const customerId = ctx.searchParams.get('customerId') ?? '';

  const where = {
    orgId,
    ...(customerId ? { customerId } : {}),
    ...(q
      ? {
          OR: [
            { reference: { contains: q, mode: 'insensitive' } },
            { customer: { name: { contains: q, mode: 'insensitive' } } },
            { customer: { businessName: { contains: q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    db.customerPayment.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      take,
      skip,
      include: {
        customer: { select: { id: true, name: true, businessName: true } },
        receiver: { select: { name: true } },
        allocations: {
          include: {
            invoice: {
              select: { id: true, number: true, status: true, total: true, amountPaid: true, wholesaleOrder: { select: { code: true } } },
            },
          },
        },
      },
    }),
    db.customerPayment.count({ where }),
  ]);

  return listResponse(
    rows.map((p) => ({
      id: p.id,
      customerName: p.customer.businessName || p.customer.name,
      customerId: p.customer.id,
      amount: p.amount,
      method: p.method,
      reference: p.reference,
      notes: p.notes,
      receivedAt: p.receivedAt,
      receivedByName: p.receiver?.name ?? null,
      allocatedTotal: p.allocations.reduce((s, a) => s + a.amount, 0),
      allocations: p.allocations.map((a) => ({
        id: a.id,
        amount: a.amount,
        invoiceNumber: a.invoice.number,
        invoiceStatus: a.invoice.status,
        orderCode: a.invoice.wholesaleOrder?.code ?? null,
      })),
    })),
    total,
    page,
    pageSize,
  );
});

// ---------- POST: record a customer payment ----------

const paymentSchema = z.object({
  customerId: z.string().min(1, 'Customer is required.'),
  amount: z.number().int('Amount must be an integer amount of pesewas.').positive('Amount must be greater than zero.').max(1_000_000_000),
  method: z.enum(['CASH', 'BANK', 'MOMO']),
  reference: z.string().trim().max(200).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().min(1),
        amount: z.number().int('Allocation must be an integer amount of pesewas.').positive('Allocation must be greater than zero.'),
      }),
    )
    .max(100)
    .optional(),
});

export const POST = route({ permission: 'wholesale.invoices.manage' }, async (ctx) => {
  const input = validate(paymentSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const result = await db.$transaction(
    async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId, orgId } });
      if (!customer) throw new ApiError(400, 'CUSTOMER_INVALID', 'Customer not found.');

      // Duplicate guard: same customer + amount + reference within 60 seconds.
      const since = new Date(Date.now() - 60_000);
      const dupe = await tx.customerPayment.findFirst({
        where: {
          orgId,
          customerId: input.customerId,
          amount: input.amount,
          reference: input.reference ?? null,
          receivedAt: { gte: since },
        },
      });
      if (dupe) throw new ApiError(409, 'DUPLICATE_PAYMENT', 'An identical payment was recorded less than a minute ago.');

      const payment = await tx.customerPayment.create({
        data: {
          orgId,
          customerId: input.customerId,
          amount: input.amount,
          method: input.method,
          reference: input.reference ?? null,
          notes: input.notes ?? null,
          receivedBy: userId,
        },
      });

      // Receipt: Dr Cash/Bank/MoMo / Cr Accounts Receivable.
      await postCustomerPaymentJournal(tx, { orgId, paymentId: payment.id, method: input.method, amount: input.amount, userId });

      // Resolve the allocation plan.
      let plan: { invoiceId: string; amount: number }[];
      if (input.allocations && input.allocations.length > 0) {
        const sum = input.allocations.reduce((s, a) => s + a.amount, 0);
        if (sum > input.amount) {
          throw new ApiError(400, 'OVER_ALLOCATION', `Allocations (GH₵ ${(sum / 100).toFixed(2)}) exceed the payment amount (GH₵ ${(input.amount / 100).toFixed(2)}).`);
        }
        for (const a of input.allocations) {
          const inv = await tx.invoice.findFirst({ where: { id: a.invoiceId, orgId } });
          if (!inv) throw new ApiError(400, 'INVOICE_INVALID', 'Invoice not found.');
          if (inv.customerId !== input.customerId) {
            throw new ApiError(400, 'INVOICE_INVALID', `Invoice ${inv.number} belongs to a different customer.`);
          }
        }
        plan = input.allocations;
      } else {
        // Auto-allocate FIFO to the customer's oldest unpaid invoices.
        const openInvoices = await tx.invoice.findMany({
          where: { orgId, customerId: input.customerId, status: { in: ['UNPAID', 'PARTIALLY_PAID'] } },
          orderBy: { issuedAt: 'asc' },
        });
        plan = [];
        let left = input.amount;
        for (const inv of openInvoices) {
          if (left <= 0) break;
          const balance = inv.total - inv.amountPaid;
          if (balance <= 0) continue;
          const take = Math.min(balance, left);
          plan.push({ invoiceId: inv.id, amount: take });
          left -= take;
        }
      }

      const allocationResults: { invoiceNumber: string; amount: number; status: string }[] = [];
      const affectedOrders = new Set<string>();
      for (const alloc of plan) {
        await tx.customerPaymentAllocation.create({
          data: { paymentId: payment.id, invoiceId: alloc.invoiceId, amount: alloc.amount },
        });
        const { invoice, newStatus } = await applyAllocationToInvoice(tx, alloc.invoiceId, alloc.amount);
        if (invoice.wholesaleOrderId) affectedOrders.add(invoice.wholesaleOrderId);
        allocationResults.push({ invoiceNumber: invoice.number, amount: alloc.amount, status: newStatus });
      }

      const completedOrders = await syncOrdersAfterPayment(tx, [...affectedOrders], userId);

      const allocatedTotal = plan.reduce((s, a) => s + a.amount, 0);
      return {
        paymentId: payment.id,
        amount: input.amount,
        allocatedTotal,
        unallocated: input.amount - allocatedTotal,
        allocations: allocationResults,
        completedOrders,
      };
    },
    { timeout: 30000 },
  );

  await audit({
    orgId,
    userId,
    action: 'wholesale.payment.recorded',
    entityType: 'CustomerPayment',
    entityId: result.paymentId,
    meta: {
      amount: input.amount,
      method: input.method,
      reference: input.reference ?? null,
      allocations: result.allocations,
      unallocated: result.unallocated,
      completedOrders: result.completedOrders,
    },
  });

  // Task 81 — the customer's payment confirmation (SMS/email per the admin's
  // automation config) is enqueued post-commit; never blocks the response.
  after(() => queuePaymentConfirmation(orgId, result.paymentId));

  return result;
});
