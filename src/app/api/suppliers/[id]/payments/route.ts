// Repent Enterprise — supplier payments: record (with journal + duplicate guard) and list.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { postSupplierPaymentJournal } from '@/lib/accounting';

const DUPLICATE_WINDOW_MS = 60_000;

const paymentSchema = z.object({
  amount: z.number().int().positive('Amount must be greater than zero'),
  method: z.enum(['CASH', 'BANK', 'MOMO']),
  reference: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(500).nullish(),
  purchaseOrderId: z.string().trim().max(40).nullish(),
});

export const POST = route({ permission: 'supplier.payments.manage' }, async (ctx) => {
  const input = validate(paymentSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const supplierId = ctx.params.id;
  const userId = ctx.user.id;

  const supplier = await db.supplier.findFirst({ where: { id: supplierId, orgId } });
  if (!supplier) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found.');

  if (input.purchaseOrderId) {
    const po = await db.purchaseOrder.findFirst({
      where: { id: input.purchaseOrderId, orgId, supplierId },
    });
    if (!po) throw new ApiError(400, 'PO_INVALID', 'The selected purchase order does not belong to this supplier.');
  }

  // Duplicate guard: an identical amount + reference for this supplier within the
  // last 60 seconds is treated as an accidental double submission (e.g. double-click).
  const cutoff = new Date(Date.now() - DUPLICATE_WINDOW_MS);
  const duplicate = await db.supplierPayment.findFirst({
    where: {
      supplierId,
      amount: input.amount,
      reference: input.reference ?? null,
      paidAt: { gte: cutoff },
    },
  });
  if (duplicate) {
    throw new ApiError(409, 'DUPLICATE', 'An identical supplier payment was just recorded. Please wait a moment before submitting again.');
  }

  const result = await db.$transaction(async (tx) => {
    const payment = await tx.supplierPayment.create({
      data: {
        orgId,
        supplierId,
        purchaseOrderId: input.purchaseOrderId ?? null,
        amount: input.amount,
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        createdBy: userId,
      },
    });

    await postSupplierPaymentJournal(tx, {
      orgId, paymentId: payment.id, method: payment.method, amount: payment.amount,
      reference: payment.reference ?? undefined, userId,
    });

    const [receivedAgg, paidAgg] = await Promise.all([
      tx.goodsReceipt.aggregate({ where: { supplierId }, _sum: { total: true } }),
      tx.supplierPayment.aggregate({ where: { supplierId }, _sum: { amount: true } }),
    ]);
    const totalReceived = receivedAgg._sum.total ?? 0;
    const totalPaid = paidAgg._sum.amount ?? 0;

    return { payment, totalReceived, totalPaid, outstanding: totalReceived - totalPaid };
  });

  await audit({
    orgId, userId,
    action: 'supplier.payment.recorded', entityType: 'SupplierPayment', entityId: result.payment.id,
    meta: {
      supplier: supplier.name, amount: input.amount, method: input.method,
      reference: input.reference ?? null, purchaseOrderId: input.purchaseOrderId ?? null,
    },
  });

  return result;
});

export const GET = route({ permission: 'suppliers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const supplierId = ctx.params.id;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);

  const supplier = await db.supplier.findFirst({ where: { id: supplierId, orgId } });
  if (!supplier) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found.');

  const where = { supplierId };
  const [total, payments] = await Promise.all([
    db.supplierPayment.count({ where }),
    db.supplierPayment.findMany({
      where,
      orderBy: { paidAt: 'desc' },
      skip,
      take,
      select: {
        id: true, amount: true, method: true, reference: true, paidAt: true, notes: true,
        purchaseOrder: { select: { code: true } },
        creator: { select: { name: true } },
      },
    }),
  ]);

  const items = payments.map((p) => ({
    id: p.id,
    amount: p.amount,
    method: p.method,
    reference: p.reference,
    paidAt: p.paidAt,
    notes: p.notes,
    purchaseOrderCode: p.purchaseOrder?.code ?? null,
    createdBy: p.creator?.name ?? null,
  }));

  return listResponse(items, total, page, pageSize);
});
