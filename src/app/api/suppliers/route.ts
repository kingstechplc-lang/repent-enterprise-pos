// Repent Enterprise — suppliers: paginated list with trade totals, create supplier.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'suppliers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const active = ctx.searchParams.get('active');

  const where = {
    orgId,
    ...(q ? { OR: [
      { name: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q, mode: 'insensitive' } },
      { contactPerson: { contains: q, mode: 'insensitive' } },
    ] } : {}),
    ...(active === 'true' ? { isActive: true } : active === 'false' ? { isActive: false } : {}),
  };

  const [total, suppliers] = await Promise.all([
    db.supplier.count({ where }),
    db.supplier.findMany({ where, orderBy: { name: 'asc' }, skip, take }),
  ]);

  // Trade aggregates per supplier (org-wide): goods received value vs payments made.
  const [receiptTotals, paymentTotals] = await Promise.all([
    db.goodsReceipt.groupBy({ by: ['supplierId'], where: { orgId }, _sum: { total: true } }),
    db.supplierPayment.groupBy({ by: ['supplierId'], where: { orgId }, _sum: { amount: true } }),
  ]);
  const receivedMap = new Map(receiptTotals.map((r) => [r.supplierId, r._sum.total ?? 0]));
  const paidMap = new Map(paymentTotals.map((p) => [p.supplierId, p._sum.amount ?? 0]));

  const items = suppliers.map((s) => {
    const totalReceived = receivedMap.get(s.id) ?? 0;
    const totalPaid = paidMap.get(s.id) ?? 0;
    return { ...s, totalReceived, totalPaid, outstanding: totalReceived - totalPaid };
  });

  return listResponse(items, total, page, pageSize);
});

const createSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required').max(160),
  contactPerson: z.string().trim().max(120).nullish(),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().email('Invalid email address').max(160).nullish().or(z.literal('').transform(() => null)),
  address: z.string().trim().max(300).nullish(),
  paymentTerms: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(1000).nullish(),
});

export const POST = route({ permission: 'suppliers.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const supplier = await db.supplier.create({
    data: {
      orgId,
      name: input.name,
      contactPerson: input.contactPerson ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
      address: input.address ?? null,
      paymentTerms: input.paymentTerms ?? null,
      notes: input.notes ?? null,
    },
  });

  await audit({
    orgId, userId: ctx.user.id,
    action: 'supplier.created', entityType: 'Supplier', entityId: supplier.id,
    meta: { name: supplier.name, contactPerson: supplier.contactPerson, phone: supplier.phone },
  });

  return { ...supplier, totalReceived: 0, totalPaid: 0, outstanding: 0 };
});
