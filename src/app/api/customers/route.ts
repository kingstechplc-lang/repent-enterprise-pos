// Repent Enterprise — customers: paginated directory with loyalty + lifetime
// spend aggregates, and customer creation with duplicate-phone protection.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, pagination, listResponse, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { CUSTOMER_TYPES } from '@/lib/types';

/** Phone numbers are stored normalized: spaces and dashes stripped. */
const PHONE_RE = /^[+0-9]{7,20}$/;
const phoneField = z.preprocess(
  (v) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v),
  z.union([
    z.string().regex(PHONE_RE, 'Phone must be 7–20 digits, optionally starting with +'),
    z.literal(''),
    z.null(),
  ]).optional()
);
const emailField = z.union([z.string().trim().email('Invalid email address').max(160), z.literal('')]).nullish();
const textField = (max: number) => z.string().trim().max(max).nullish();

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { page, pageSize, take, skip } = pagination(ctx.searchParams);
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const type = ctx.searchParams.get('type');
  const active = ctx.searchParams.get('active');

  const where = {
    orgId,
    ...(q ? { OR: [
      { name: { contains: q, mode: 'insensitive' } },
      { phone: { contains: q, mode: 'insensitive' } },
      { code: { contains: q, mode: 'insensitive' } },
      { businessName: { contains: q, mode: 'insensitive' } },
    ] } : {}),
    ...(type === 'RETAIL' || type === 'WHOLESALE' ? { type } : {}),
    ...(active === 'true' ? { isActive: true } : active === 'false' ? { isActive: false } : {}),
  };

  const [total, customers] = await Promise.all([
    db.customer.count({ where }),
    db.customer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: {
        customerGroup: { select: { name: true } },
        loyaltyAccount: { select: { pointsBalance: true } },
      },
    }),
  ]);

  // Lifetime spend per customer (voided sales excluded — they are not spend).
  const spend = await db.sale.groupBy({
    by: ['customerId'],
    where: {
      orgId,
      customerId: { in: customers.map((c) => c.id) },
      status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] },
    },
    _sum: { total: true },
  });
  const spendMap = new Map(spend.map((s) => [s.customerId!, s._sum.total ?? 0]));

  const items = customers.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    phone: c.phone,
    email: c.email,
    type: c.type,
    customerGroupId: c.customerGroupId,
    groupName: c.customerGroup?.name ?? null,
    businessName: c.businessName,
    wholesaleStatus: c.wholesaleStatus,
    loyaltyPoints: c.loyaltyAccount?.pointsBalance ?? 0,
    isActive: c.isActive,
    createdAt: c.createdAt,
    totalSpend: spendMap.get(c.id) ?? 0,
  }));
  return listResponse(items, total, page, pageSize);
});

const createSchema = z.object({
  name: z.string().trim().min(2, 'Customer name is required').max(160),
  phone: phoneField,
  email: emailField,
  address: textField(300),
  // Task 81 — optional birthday for the consent-gated automated greeting
  birthday: z.union([z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be a YYYY-MM-DD date.'), z.literal(''), z.null()]).nullish(),
  type: z.enum(CUSTOMER_TYPES).default('RETAIL'),
  customerGroupId: z.string().trim().max(50).nullish(),
  businessName: textField(160),
  taxId: textField(80),
  notes: textField(2000),
});

export const POST = route({ permission: 'customers.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const phone = input.phone === undefined || input.phone === null || input.phone === '' ? null : input.phone;
  const email = input.email && input.email !== '' ? input.email : null;

  // No silent duplicates: same phone in the org is rejected with the existing record.
  if (phone) {
    const existing = await db.customer.findFirst({ where: { orgId, phone }, select: { id: true, name: true, code: true, isActive: true } });
    if (existing) {
      throw new ApiError(409, 'DUPLICATE_CUSTOMER', 'A customer with this phone number already exists.', {
        customerId: existing.id,
        customerName: existing.name,
        customerCode: existing.code,
        phone,
      });
    }
  }

  if (input.customerGroupId) {
    const group = await db.customerGroup.findFirst({ where: { id: input.customerGroupId, orgId }, select: { id: true } });
    if (!group) throw new ApiError(400, 'INVALID_CUSTOMER_GROUP', 'The selected customer group does not exist.');
  }

  const customer = await db.$transaction(async (tx) => {
    const code = await nextCode(tx, orgId, 'customer', 'CUS');
    return tx.customer.create({
      data: {
        orgId,
        code,
        name: input.name,
        phone,
        email,
        address: input.address ?? null,
        birthday: input.birthday ? new Date(`${input.birthday}T00:00:00.000Z`) : null,
        type: input.type,
        customerGroupId: input.customerGroupId ?? null,
        businessName: input.businessName ?? null,
        taxId: input.taxId ?? null,
        notes: input.notes ?? null,
        // Wholesale defaults per policy: active trade account, no credit until approved.
        ...(input.type === 'WHOLESALE' ? { wholesaleStatus: 'ACTIVE', creditLimit: 0, creditTermsDays: 0 } : {}),
      },
    });
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'customer.created',
    entityType: 'Customer',
    entityId: customer.id,
    meta: { code: customer.code, name: customer.name, phone: customer.phone, type: customer.type },
  });

  return {
    ...customer,
    groupName: null,
    loyaltyPoints: 0,
    totalSpend: 0,
  };
});
