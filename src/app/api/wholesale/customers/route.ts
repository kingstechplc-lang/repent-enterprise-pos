// Repent Enterprise — wholesale customer accounts: directory with price list,
// sales rep, credit limit and outstanding balance + account creation.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';

// ---------- GET: wholesale accounts directory ----------

export const GET = route({ permission: 'wholesale.customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);
  const q = ctx.searchParams.get('q')?.trim() ?? '';

  const where = {
    orgId,
    type: 'WHOLESALE',
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { businessName: { contains: q, mode: 'insensitive' } },
            { code: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    db.customer.findMany({
      where,
      orderBy: { name: 'asc' },
      take,
      skip,
      include: {
        priceList: { select: { id: true, name: true } },
        salesRep: { select: { id: true, name: true } },
        invoices: { where: { status: { in: ['UNPAID', 'PARTIALLY_PAID'] } }, select: { total: true, amountPaid: true } },
      },
    }),
    db.customer.count({ where }),
  ]);

  // Active org users power the sales-rep select (no standalone staff API yet).
  const salesReps = await db.user.findMany({
    where: { orgId, isActive: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true },
  });

  return {
    ...listResponse(
      rows.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        businessName: c.businessName,
        phone: c.phone,
        email: c.email,
        address: c.address,
        taxId: c.taxId,
        creditLimit: c.creditLimit,
        creditTermsDays: c.creditTermsDays,
        priceListId: c.priceList?.id ?? null,
        priceListName: c.priceList?.name ?? null,
        salesRepId: c.salesRep?.id ?? null,
        salesRepName: c.salesRep?.name ?? null,
        wholesaleStatus: c.wholesaleStatus,
        deliveryAddress: c.deliveryAddress,
        deliveryNotes: c.deliveryNotes,
        isActive: c.isActive,
        outstanding: c.invoices.reduce((s, i) => s + (i.total - i.amountPaid), 0),
        createdAt: c.createdAt,
      })),
      total,
      page,
      pageSize,
    ),
    salesReps,
  };
});

// ---------- POST: create a wholesale account ----------

const createSchema = z.object({
  name: z.string().trim().min(2, 'Contact name is required.').max(200),
  businessName: z.string().trim().max(200).nullish(),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().email('Enter a valid email address.').max(200).nullish(),
  address: z.string().trim().max(500).nullish(),
  taxId: z.string().trim().max(60).nullish(),
  priceListId: z.string().nullish(),
  salesRepId: z.string().nullish(),
  creditLimit: z.number().int('Credit limit must be an integer amount of pesewas.').min(0, 'Credit limit cannot be negative.').max(1_000_000_000).default(0),
  creditTermsDays: z.number().int('Credit terms must be a whole number of days.').min(0).max(120, 'Credit terms must be at most 120 days.').default(0),
  deliveryAddress: z.string().trim().max(500).nullish(),
  deliveryNotes: z.string().trim().max(1000).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

export const POST = route({ permission: 'wholesale.customers.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const customer = await db.$transaction(async (tx) => {
    if (input.priceListId) {
      const pl = await tx.priceList.findFirst({ where: { id: input.priceListId, orgId } });
      if (!pl) throw new ApiError(400, 'PRICE_LIST_INVALID', 'Price list not found.');
    }
    if (input.salesRepId) {
      const rep = await tx.user.findFirst({ where: { id: input.salesRepId, orgId } });
      if (!rep) throw new ApiError(400, 'SALES_REP_INVALID', 'Sales rep not found.');
    }
    const code = await nextCode(tx, orgId, 'customer', 'CUS');
    return tx.customer.create({
      data: {
        orgId,
        code,
        name: input.name,
        businessName: input.businessName ?? null,
        phone: input.phone ?? null,
        email: input.email ?? null,
        address: input.address ?? null,
        type: 'WHOLESALE',
        taxId: input.taxId ?? null,
        creditLimit: input.creditLimit,
        creditTermsDays: input.creditTermsDays,
        priceListId: input.priceListId ?? null,
        salesRepId: input.salesRepId ?? null,
        wholesaleStatus: 'ACTIVE',
        deliveryAddress: input.deliveryAddress ?? null,
        deliveryNotes: input.deliveryNotes ?? null,
        notes: input.notes ?? null,
      },
    });
  });

  await audit({
    orgId,
    userId,
    action: 'wholesale.customer.created',
    entityType: 'Customer',
    entityId: customer.id,
    meta: { code: customer.code, name: customer.name, businessName: customer.businessName, creditLimit: customer.creditLimit },
  });

  return { id: customer.id, code: customer.code, name: customer.name };
});
