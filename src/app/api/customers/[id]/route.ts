// Repent Enterprise — customer detail: profile, consents, journey (privacy-
// filtered), loyalty account, purchase history. PATCH with credit-limit
// permission separation. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { hasPermission } from '@/lib/permissions';
import { WHOLESALE_STATUS } from '@/lib/types';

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

const SENSITIVE_JOURNEY_FIELDS = ['expectedDeliveryDate', 'babyName', 'babyDob', 'babyGender'] as const;

function parseInterests(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((i) => typeof i === 'string') : [];
  } catch {
    return [];
  }
}

/** Full detail payload. Sensitive journey fields are stripped unless `sensitiveOk`. */
async function loadDetail(orgId: string, customerId: string, sensitiveOk: boolean) {
  const customer = await db.customer.findFirst({
    where: { id: customerId, orgId },
    include: {
      customerGroup: { select: { id: true, name: true, discountBp: true } },
      priceList: { select: { id: true, name: true } },
      salesRep: { select: { id: true, name: true } },
      consents: { orderBy: { type: 'asc' } },
      journey: true,
      loyaltyAccount: {
        include: {
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 10,
            include: { user: { select: { name: true } } },
          },
        },
      },
    },
  });
  if (!customer) return null;

  const [purchaseAgg, recentSales] = await Promise.all([
    db.sale.aggregate({
      where: { customerId, status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] } },
      _count: true,
      _sum: { total: true },
      _max: { createdAt: true },
    }),
    db.sale.findMany({
      where: { customerId, status: { notIn: ['VOID', 'PENDING_PAYMENT', 'CANCELLED'] } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, code: true, createdAt: true, total: true, status: true, channel: true },
    }),
  ]);

  const journey = customer.journey
    ? {
        id: customer.journey.id,
        stage: customer.journey.stage,
        expectedDeliveryDate: sensitiveOk ? customer.journey.expectedDeliveryDate : null,
        babyName: sensitiveOk ? customer.journey.babyName : null,
        babyDob: sensitiveOk ? customer.journey.babyDob : null,
        babyGender: sensitiveOk ? customer.journey.babyGender : null,
        interests: parseInterests(customer.journey.interests),
        notes: customer.journey.notes,
        optedOut: customer.journey.optedOut,
        enrolledAt: customer.journey.enrolledAt,
        hiddenFields: sensitiveOk ? [] : [...SENSITIVE_JOURNEY_FIELDS],
      }
    : null;

  return {
    customer: {
      id: customer.id,
      code: customer.code,
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      address: customer.address,
      type: customer.type,
      customerGroupId: customer.customerGroupId,
      groupName: customer.customerGroup?.name ?? null,
      groupDiscountBp: customer.customerGroup?.discountBp ?? null,
      businessName: customer.businessName,
      taxId: customer.taxId,
      creditLimit: customer.creditLimit,
      creditTermsDays: customer.creditTermsDays,
      priceListId: customer.priceListId,
      priceListName: customer.priceList?.name ?? null,
      salesRepId: customer.salesRepId,
      salesRepName: customer.salesRep?.name ?? null,
      wholesaleStatus: customer.wholesaleStatus,
      deliveryAddress: customer.deliveryAddress,
      deliveryNotes: customer.deliveryNotes,
      notes: customer.notes,
      isActive: customer.isActive,
      createdAt: customer.createdAt,
    },
    consents: customer.consents.map((c) => ({
      id: c.id, type: c.type, granted: c.granted, version: c.version,
      source: c.source, grantedAt: c.grantedAt, revokedAt: c.revokedAt,
    })),
    journey,
    loyalty: customer.loyaltyAccount
      ? {
          pointsBalance: customer.loyaltyAccount.pointsBalance,
          transactions: customer.loyaltyAccount.transactions.map((t) => ({
            id: t.id, type: t.type, points: t.points, note: t.note,
            createdAt: t.createdAt, createdBy: t.user?.name ?? null,
          })),
        }
      : null,
    purchases: {
      count: purchaseAgg._count,
      totalSpend: purchaseAgg._sum.total ?? 0,
      lastPurchaseAt: purchaseAgg._max.createdAt,
    },
    recentSales,
    canViewSensitive: sensitiveOk,
  };
}

export const GET = route({ permission: 'customers.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sensitiveOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'customer_sensitive_data.view');

  const existing = await db.customer.findFirst({
    where: { id: ctx.params.id, orgId },
    select: { id: true, journey: { select: { id: true } } },
  });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  const detail = await loadDetail(orgId, ctx.params.id, sensitiveOk);
  if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  // Privacy: accessing a journey with full sensitive visibility is audited.
  if (existing.journey && sensitiveOk) {
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'sensitive_data.accessed',
      entityType: 'CustomerJourney',
      entityId: existing.journey.id,
      meta: { context: 'customer_detail', customerId: ctx.params.id },
    });
  }
  return detail;
});

const patchSchema = z.object({
  name: z.string().trim().min(2, 'Customer name is required').max(160).optional(),
  phone: phoneField,
  email: emailField,
  address: textField(300),
  // Task 81 — optional birthday for the consent-gated automated greeting
  birthday: z.union([z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be a YYYY-MM-DD date.'), z.literal(''), z.null()]).nullish(),
  customerGroupId: z.string().trim().max(50).nullish(),
  notes: textField(2000),
  isActive: z.boolean().optional(),
  // Wholesale profile fields
  businessName: textField(160),
  taxId: textField(80),
  creditLimit: z.number().int().min(0).max(1_000_000_000).optional(),
  priceListId: z.string().trim().max(50).nullish(),
  salesRepId: z.string().trim().max(50).nullish(),
  wholesaleStatus: z.enum(WHOLESALE_STATUS).optional(),
  deliveryAddress: textField(300),
  deliveryNotes: textField(1000),
});

export const PATCH = route({ permission: 'customers.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;

  const customer = await db.customer.findFirst({ where: { id: ctx.params.id, orgId } });
  if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');

  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.phone !== undefined) {
    const phone = input.phone === '' || input.phone === null ? null : input.phone;
    if (phone) {
      const dupe = await db.customer.findFirst({
        where: { orgId, phone, id: { not: customer.id } },
        select: { id: true, name: true, code: true },
      });
      if (dupe) {
        throw new ApiError(409, 'DUPLICATE_CUSTOMER', 'Another customer with this phone number already exists.', {
          customerId: dupe.id,
          customerName: dupe.name,
          customerCode: dupe.code,
          phone,
        });
      }
    }
    data.phone = phone;
  }
  if (input.email !== undefined) data.email = input.email && input.email !== '' ? input.email : null;
  if (input.address !== undefined) data.address = input.address ?? null;
  if (input.birthday !== undefined) data.birthday = input.birthday ? new Date(`${input.birthday}T00:00:00.000Z`) : null;
  if (input.notes !== undefined) data.notes = input.notes ?? null;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  if (input.businessName !== undefined) data.businessName = input.businessName ?? null;
  if (input.taxId !== undefined) data.taxId = input.taxId ?? null;
  if (input.wholesaleStatus !== undefined) data.wholesaleStatus = input.wholesaleStatus;
  if (input.deliveryAddress !== undefined) data.deliveryAddress = input.deliveryAddress ?? null;
  if (input.deliveryNotes !== undefined) data.deliveryNotes = input.deliveryNotes ?? null;

  if (input.customerGroupId !== undefined) {
    if (input.customerGroupId) {
      const group = await db.customerGroup.findFirst({ where: { id: input.customerGroupId, orgId }, select: { id: true } });
      if (!group) throw new ApiError(400, 'INVALID_CUSTOMER_GROUP', 'The selected customer group does not exist.');
      data.customerGroupId = input.customerGroupId;
    } else {
      data.customerGroupId = null;
    }
  }
  if (input.priceListId !== undefined) {
    if (input.priceListId) {
      const pl = await db.priceList.findFirst({ where: { id: input.priceListId, orgId }, select: { id: true } });
      if (!pl) throw new ApiError(400, 'INVALID_PRICE_LIST', 'The selected price list does not exist.');
      data.priceListId = input.priceListId;
    } else {
      data.priceListId = null;
    }
  }
  if (input.salesRepId !== undefined) {
    if (input.salesRepId) {
      const rep = await db.user.findFirst({ where: { id: input.salesRepId, orgId }, select: { id: true } });
      if (!rep) throw new ApiError(400, 'INVALID_SALES_REP', 'The selected sales representative does not exist.');
      data.salesRepId = input.salesRepId;
    } else {
      data.salesRepId = null;
    }
  }

  // Credit limit changes are separated: they require wholesale credit authority.
  let creditLimitChanged = false;
  if (input.creditLimit !== undefined && input.creditLimit !== customer.creditLimit) {
    const creditOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'wholesale.credit.manage');
    if (!creditOk) {
      throw new ApiError(403, 'CREDIT_LIMIT_FORBIDDEN', 'Changing credit limits requires the wholesale credit management permission.');
    }
    data.creditLimit = input.creditLimit;
    creditLimitChanged = true;
  }

  const changed = Object.keys(data);
  if (changed.length > 0) {
    await db.customer.update({ where: { id: customer.id }, data });
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'customer.updated',
      entityType: 'Customer',
      entityId: customer.id,
      meta: { changed, code: customer.code, name: data.name ?? customer.name },
    });
    if (creditLimitChanged) {
      await audit({
        orgId,
        userId: ctx.user.id,
        action: 'customer.credit_limit_changed',
        entityType: 'Customer',
        entityId: customer.id,
        meta: { old: customer.creditLimit, new: input.creditLimit, code: customer.code },
      });
    }
  }

  const sensitiveOk = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'customer_sensitive_data.view');
  const detail = await loadDetail(orgId, customer.id, sensitiveOk);
  return { ...detail, changed };
});
