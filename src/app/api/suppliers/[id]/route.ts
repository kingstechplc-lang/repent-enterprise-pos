// Repent Enterprise — supplier detail (with PO + payment history) and update.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'suppliers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;

  const supplier = await db.supplier.findFirst({ where: { id, orgId } });
  if (!supplier) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found.');

  const [purchaseOrders, payments, receivedAgg, paidAgg] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { supplierId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true, code: true, status: true, total: true, expectedDate: true, createdAt: true,
        _count: { select: { lines: true, goodsReceipts: true } },
        lines: { select: { qtyOrdered: true, qtyReceived: true } },
      },
    }),
    db.supplierPayment.findMany({
      where: { supplierId: id },
      orderBy: { paidAt: 'desc' },
      take: 20,
      select: {
        id: true, amount: true, method: true, reference: true, paidAt: true, notes: true,
        purchaseOrder: { select: { code: true } },
        creator: { select: { name: true } },
      },
    }),
    db.goodsReceipt.aggregate({ where: { supplierId: id }, _sum: { total: true } }),
    db.supplierPayment.aggregate({ where: { supplierId: id }, _sum: { amount: true } }),
  ]);

  const totalReceived = receivedAgg._sum.total ?? 0;
  const totalPaid = paidAgg._sum.amount ?? 0;

  return {
    ...supplier,
    totalReceived,
    totalPaid,
    outstanding: totalReceived - totalPaid,
    purchaseOrders: purchaseOrders.map((po) => ({
      id: po.id,
      code: po.code,
      status: po.status,
      total: po.total,
      expectedDate: po.expectedDate,
      createdAt: po.createdAt,
      lineCount: po._count.lines,
      receiptCount: po._count.goodsReceipts,
      qtyOrdered: po.lines.reduce((s, l) => s + l.qtyOrdered, 0),
      qtyReceived: po.lines.reduce((s, l) => s + l.qtyReceived, 0),
    })),
    payments: payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      reference: p.reference,
      paidAt: p.paidAt,
      notes: p.notes,
      purchaseOrderCode: p.purchaseOrder?.code ?? null,
      createdBy: p.creator?.name ?? null,
    })),
  };
});

const updateSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required').max(160).optional(),
  contactPerson: z.string().trim().max(120).nullish(),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().email('Invalid email address').max(160).nullish().or(z.literal('').transform(() => null)),
  address: z.string().trim().max(300).nullish(),
  paymentTerms: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'suppliers.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(updateSchema, ctx.body);

  const existing = await db.supplier.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Supplier not found.');

  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.contactPerson !== undefined) data.contactPerson = input.contactPerson ?? null;
  if (input.phone !== undefined) data.phone = input.phone ?? null;
  if (input.email !== undefined) data.email = input.email ?? null;
  if (input.address !== undefined) data.address = input.address ?? null;
  if (input.paymentTerms !== undefined) data.paymentTerms = input.paymentTerms ?? null;
  if (input.notes !== undefined) data.notes = input.notes ?? null;
  if (input.isActive !== undefined) data.isActive = input.isActive;

  const supplier = await db.supplier.update({ where: { id }, data });

  await audit({
    orgId, userId: ctx.user.id,
    action: 'supplier.updated', entityType: 'Supplier', entityId: supplier.id,
    meta: { name: supplier.name, isActive: supplier.isActive, fields: Object.keys(data) },
  });

  return supplier;
});
