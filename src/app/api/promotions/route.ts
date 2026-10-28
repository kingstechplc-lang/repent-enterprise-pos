// Repent Enterprise — promotions: list with scope labels + creation.
// Value semantics: PERCENT = basis points (500 = 5%, max 10000 = 100%),
// FIXED = minor units (pesewas) off the qualifying line/order.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { PROMOTION_TYPES, PROMOTION_SCOPES } from '@/lib/types';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const dateField = (label: string) =>
  z.preprocess((v) => {
    if (v === null || v === undefined || v === '') return null;
    const d = new Date(String(v));
    return isNaN(d.getTime()) ? String(v) : d;
  }, z.date({ message: `${label} must be a valid date.` }).nullish());

export const promotionCreateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120, 'Name must be at most 120 characters.'),
  description: optStr(500),
  type: z.enum(PROMOTION_TYPES),
  value: z.number().int('Value must be an integer.').min(1, 'Value must be greater than zero.'),
  scope: z.enum(PROMOTION_SCOPES),
  categoryId: z.string().nullish(),
  productId: z.string().nullish(),
  minQty: z.number().int().min(1, 'Minimum quantity must be at least 1.').max(1000).default(1),
  branchId: z.string().nullish(),
  startsAt: dateField('Start date'),
  endsAt: dateField('End date'),
  isActive: z.boolean().default(true),
}).superRefine((data, ctx) => {
  if (data.type === 'PERCENT' && data.value > 10000) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percentage discount cannot exceed 100%.' });
  }
  if (data.scope === 'CATEGORY' && !data.categoryId) {
    ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'A category is required for category-scoped promotions.' });
  }
  if (data.scope === 'PRODUCT' && !data.productId) {
    ctx.addIssue({ code: 'custom', path: ['productId'], message: 'A product is required for product-scoped promotions.' });
  }
  if (data.startsAt && data.endsAt && data.endsAt <= data.startsAt) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End date must be after the start date.' });
  }
});

/** Validates scope targets + branch ownership; returns the ids to persist (null when not applicable). */
export async function validatePromotionRefs(
  orgId: string,
  data: { scope: string; categoryId?: string | null; productId?: string | null; branchId?: string | null },
): Promise<{ categoryId: string | null; productId: string | null; branchId: string | null }> {
  let categoryId: string | null = null;
  let productId: string | null = null;
  let branchId: string | null = null;

  if (data.scope === 'CATEGORY') {
    const cat = await db.category.findUnique({ where: { id: data.categoryId ?? '' } });
    if (!cat || cat.orgId !== orgId) throw new ApiError(400, 'CATEGORY_INVALID', 'The selected category does not exist.');
    categoryId = cat.id;
  }
  if (data.scope === 'PRODUCT') {
    const prod = await db.product.findUnique({ where: { id: data.productId ?? '' } });
    if (!prod || prod.orgId !== orgId) throw new ApiError(400, 'PRODUCT_INVALID', 'The selected product does not exist.');
    productId = prod.id;
  }
  if (data.branchId) {
    const branch = await db.branch.findUnique({ where: { id: data.branchId } });
    if (!branch || branch.orgId !== orgId) throw new ApiError(400, 'BRANCH_INVALID', 'The selected branch does not exist.');
    branchId = branch.id;
  }
  return { categoryId, productId, branchId };
}

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 50);

  const active = sp.get('active'); // 'true' | 'false' | absent = all
  const now = new Date();
  const where: Prisma.PromotionWhereInput = {
    orgId,
    ...(active === 'true' ? { isActive: true } : active === 'false' ? { isActive: false } : {}),
  };

  const [rows, total] = await Promise.all([
    db.promotion.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take, skip,
      include: {
        category: { select: { id: true, name: true, parent: { select: { name: true } } } },
        product: { select: { id: true, name: true, sku: true } },
        branch: { select: { id: true, name: true } },
      },
    }),
    db.promotion.count({ where }),
  ]);

  const items = rows.map((p) => {
    const notYetStarted = p.startsAt ? p.startsAt > now : false;
    const ended = p.endsAt ? p.endsAt < now : false;
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      type: p.type,
      value: p.value,
      scope: p.scope,
      categoryId: p.categoryId,
      categoryName: p.category ? [p.category.parent?.name, p.category.name].filter(Boolean).join(' › ') : null,
      productId: p.productId,
      productName: p.product?.name ?? null,
      productSku: p.product?.sku ?? null,
      minQty: p.minQty,
      branchId: p.branchId,
      branchName: p.branch?.name ?? null,
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      isActive: p.isActive,
      // Derived scheduling state (informational only — isActive is authoritative).
      schedule: p.isActive ? (notYetStarted ? 'SCHEDULED' : ended ? 'ENDED' : 'RUNNING') : 'INACTIVE',
      createdAt: p.createdAt,
    };
  });

  return listResponse(items, total, page, pageSize);
});

export const POST = route({ permission: 'promotions.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(promotionCreateSchema, ctx.body);
  const refs = await validatePromotionRefs(orgId, data);

  const promotion = await db.promotion.create({
    data: {
      orgId,
      name: data.name,
      description: data.description ?? null,
      type: data.type,
      value: data.value,
      scope: data.scope,
      categoryId: refs.categoryId,
      productId: refs.productId,
      minQty: data.minQty,
      branchId: refs.branchId,
      startsAt: data.startsAt ?? null,
      endsAt: data.endsAt ?? null,
      isActive: data.isActive,
    },
  });

  await audit({
    orgId,
    branchId: refs.branchId,
    userId: ctx.user.id,
    action: 'promotion.created',
    entityType: 'Promotion',
    entityId: promotion.id,
    meta: { name: promotion.name, type: promotion.type, value: promotion.value, scope: promotion.scope, minQty: promotion.minQty },
  });

  return {
    id: promotion.id,
    name: promotion.name,
    type: promotion.type,
    value: promotion.value,
    scope: promotion.scope,
  };
});
