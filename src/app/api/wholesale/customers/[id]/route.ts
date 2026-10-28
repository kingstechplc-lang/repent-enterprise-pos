// Repent Enterprise — wholesale account detail + edits. Credit limit/terms changes
// require wholesale.credit.manage and are audited with old/new values.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

// ---------- GET: account detail (invoices + payments) ----------

export const GET = route({ permission: 'wholesale.customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const customer = await db.customer.findFirst({
    where: { id: ctx.params.id, orgId, type: 'WHOLESALE' },
    include: {
      priceList: { select: { id: true, name: true } },
      salesRep: { select: { id: true, name: true } },
    },
  });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Wholesale customer not found.');

  const [invoices, payments] = await Promise.all([
    db.invoice.findMany({
      where: { customerId: customer.id },
      orderBy: { issuedAt: 'desc' },
      take: 20,
      include: { wholesaleOrder: { select: { code: true } } },
    }),
    db.customerPayment.findMany({
      where: { customerId: customer.id },
      orderBy: { receivedAt: 'desc' },
      take: 20,
      include: {
        receiver: { select: { name: true } },
        allocations: { include: { invoice: { select: { number: true } } } },
      },
    }),
  ]);

  const outstanding = invoices
    .filter((i) => i.status === 'UNPAID' || i.status === 'PARTIALLY_PAID')
    .reduce((s, i) => s + (i.total - i.amountPaid), 0);

  return {
    id: customer.id,
    code: customer.code,
    name: customer.name,
    businessName: customer.businessName,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    taxId: customer.taxId,
    creditLimit: customer.creditLimit,
    creditTermsDays: customer.creditTermsDays,
    priceListId: customer.priceList?.id ?? null,
    priceListName: customer.priceList?.name ?? null,
    salesRepId: customer.salesRep?.id ?? null,
    salesRepName: customer.salesRep?.name ?? null,
    wholesaleStatus: customer.wholesaleStatus,
    deliveryAddress: customer.deliveryAddress,
    deliveryNotes: customer.deliveryNotes,
    notes: customer.notes,
    isActive: customer.isActive,
    createdAt: customer.createdAt,
    outstanding,
    invoices: invoices.map((i) => ({
      id: i.id,
      number: i.number,
      status: i.status,
      total: i.total,
      amountPaid: i.amountPaid,
      balance: Math.max(0, i.total - i.amountPaid),
      dueDate: i.dueDate,
      issuedAt: i.issuedAt,
      orderCode: i.wholesaleOrder?.code ?? null,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      amount: p.amount,
      method: p.method,
      reference: p.reference,
      receivedAt: p.receivedAt,
      receivedByName: p.receiver?.name ?? null,
      allocations: p.allocations.map((a) => ({ amount: a.amount, invoiceNumber: a.invoice.number })),
    })),
  };
});

// ---------- PATCH: update wholesale fields ----------

const patchSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  businessName: z.string().trim().max(200).nullish(),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().email('Enter a valid email address.').max(200).nullish(),
  address: z.string().trim().max(500).nullish(),
  taxId: z.string().trim().max(60).nullish(),
  priceListId: z.string().nullish(),
  salesRepId: z.string().nullish(),
  creditLimit: z.number().int('Credit limit must be an integer amount of pesewas.').min(0).max(1_000_000_000).optional(),
  creditTermsDays: z.number().int().min(0).max(120).optional(),
  deliveryAddress: z.string().trim().max(500).nullish(),
  deliveryNotes: z.string().trim().max(1000).nullish(),
  notes: z.string().trim().max(2000).nullish(),
  wholesaleStatus: z.enum(['ACTIVE', 'HOLD', 'INACTIVE']).optional(),
});

export const PATCH = route({ permission: 'wholesale.customers.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const result = await db.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({ where: { id, orgId, type: 'WHOLESALE' } });
    if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Wholesale customer not found.');

    const canManageCredit = ctx.user.isSuperAdmin || ctx.user.permissions.includes('wholesale.credit.manage');
    const wantsCreditChange =
      (input.creditLimit !== undefined && input.creditLimit !== customer.creditLimit) ||
      (input.creditTermsDays !== undefined && input.creditTermsDays !== customer.creditTermsDays);
    if (wantsCreditChange && !canManageCredit) {
      throw new ApiError(403, 'FORBIDDEN', 'Changing credit limits or terms requires the wholesale credit management permission.');
    }

    if (input.priceListId) {
      const pl = await tx.priceList.findFirst({ where: { id: input.priceListId, orgId } });
      if (!pl) throw new ApiError(400, 'PRICE_LIST_INVALID', 'Price list not found.');
    }
    if (input.salesRepId) {
      const rep = await tx.user.findFirst({ where: { id: input.salesRepId, orgId } });
      if (!rep) throw new ApiError(400, 'SALES_REP_INVALID', 'Sales rep not found.');
    }

    const data: Record<string, unknown> = {};
    const changed: string[] = [];
    const simple: Array<[keyof typeof input, string]> = [
      ['name', 'name'], ['businessName', 'businessName'], ['phone', 'phone'], ['email', 'email'],
      ['address', 'address'], ['taxId', 'taxId'], ['deliveryAddress', 'deliveryAddress'],
      ['deliveryNotes', 'deliveryNotes'], ['notes', 'notes'],
    ];
    for (const [key, field] of simple) {
      const v = (input as any)[key];
      if (v !== undefined) {
        (data as any)[field] = v ?? null;
        changed.push(field);
      }
    }
    if (input.priceListId !== undefined) {
      data.priceListId = input.priceListId || null;
      changed.push('priceListId');
    }
    if (input.salesRepId !== undefined) {
      data.salesRepId = input.salesRepId || null;
      changed.push('salesRepId');
    }
    if (input.creditLimit !== undefined) {
      data.creditLimit = input.creditLimit;
      changed.push('creditLimit');
    }
    if (input.creditTermsDays !== undefined) {
      data.creditTermsDays = input.creditTermsDays;
      changed.push('creditTermsDays');
    }

    const statusChanged = input.wholesaleStatus !== undefined && input.wholesaleStatus !== customer.wholesaleStatus;
    if (statusChanged) {
      data.wholesaleStatus = input.wholesaleStatus;
      changed.push('wholesaleStatus');
    }

    const creditAudit =
      wantsCreditChange
        ? {
            creditLimit: { old: customer.creditLimit, new: input.creditLimit ?? customer.creditLimit },
            creditTermsDays: { old: customer.creditTermsDays, new: input.creditTermsDays ?? customer.creditTermsDays },
          }
        : null;

    if (changed.length > 0) {
      await tx.customer.update({ where: { id }, data });
    }

    return {
      code: customer.code,
      name: customer.name,
      changed,
      creditAudit,
      statusAudit: statusChanged ? { from: customer.wholesaleStatus, to: input.wholesaleStatus } : null,
    };
  });

  if (result.changed.length > 0) {
    await audit({
      orgId, userId,
      action: 'wholesale.customer.updated',
      entityType: 'Customer', entityId: id,
      meta: { code: result.code, changed: result.changed },
    });
  }
  if (result.creditAudit) {
    await audit({
      orgId, userId,
      action: 'wholesale.credit_limit_changed',
      entityType: 'Customer', entityId: id,
      meta: { code: result.code, ...result.creditAudit },
    });
  }
  if (result.statusAudit) {
    await audit({
      orgId, userId,
      action: 'wholesale.customer.status_changed',
      entityType: 'Customer', entityId: id,
      meta: { code: result.code, ...result.statusAudit },
    });
  }

  return { changed: result.changed, creditAudit: result.creditAudit, statusAudit: result.statusAudit };
});
