// Repent Enterprise — promotion detail: field updates + activate/deactivate.
// Promotions are never referenced directly by sale rows (discounts are snapshotted
// onto lines), so hard deletion is unnecessary — deactivate instead. No DELETE.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { PROMOTION_TYPES, PROMOTION_SCOPES } from '@/lib/types';
import { validatePromotionRefs } from '../route';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const dateField = (label: string) =>
  z.preprocess((v) => {
    if (v === undefined) return undefined; // absent key = leave unchanged
    if (v === null || v === '') return null;
    const d = new Date(String(v));
    return isNaN(d.getTime()) ? String(v) : d;
  }, z.date({ message: `${label} must be a valid date.` }).nullish());

const patchSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120).optional(),
  description: optStr(500).optional(),
  type: z.enum(PROMOTION_TYPES).optional(),
  value: z.number().int('Value must be an integer.').min(1, 'Value must be greater than zero.').optional(),
  scope: z.enum(PROMOTION_SCOPES).optional(),
  categoryId: z.string().nullish(),
  productId: z.string().nullish(),
  minQty: z.number().int().min(1, 'Minimum quantity must be at least 1.').max(1000).optional(),
  branchId: z.string().nullish(),
  startsAt: dateField('Start date'),
  endsAt: dateField('End date'),
  isActive: z.boolean().optional(),
}).superRefine((data, ctx) => {
  const type = data.type ?? 'PERCENT'; // value bound only checked when value changes
  if (data.value !== undefined && type === 'PERCENT' && data.value > 10000) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percentage discount cannot exceed 100%.' });
  }
  if (data.startsAt && data.endsAt && data.endsAt <= data.startsAt) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End date must be after the start date.' });
  }
});

export const PATCH = route({ permission: 'promotions.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const existing = await db.promotion.findUnique({ where: { id } });
  if (!existing || existing.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Promotion not found.');

  const data = validate(patchSchema, ctx.body);

  // Effective values after merge (for cross-field validation).
  const effScope = data.scope ?? existing.scope;
  const effType = data.type ?? existing.type;
  const effStartsAt = data.startsAt !== undefined ? data.startsAt : existing.startsAt;
  const effEndsAt = data.endsAt !== undefined ? data.endsAt : existing.endsAt;
  if (effEndsAt && effStartsAt && effEndsAt <= effStartsAt) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'End date must be after the start date.');
  }
  if (effType === 'PERCENT' && (data.value ?? existing.value) > 10000) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Percentage discount cannot exceed 100%.');
  }
  if (effScope === 'CATEGORY' && !(data.categoryId ?? existing.categoryId)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A category is required for category-scoped promotions.');
  }
  if (effScope === 'PRODUCT' && !(data.productId ?? existing.productId)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A product is required for product-scoped promotions.');
  }

  const refs = await validatePromotionRefs(orgId, {
    scope: effScope,
    categoryId: data.categoryId !== undefined ? data.categoryId : existing.categoryId,
    productId: data.productId !== undefined ? data.productId : existing.productId,
    branchId: data.branchId !== undefined ? data.branchId : existing.branchId,
  });

  const changed: string[] = [];
  if (data.name !== undefined && data.name !== existing.name) changed.push('name');
  if (data.description !== undefined && (data.description ?? null) !== existing.description) changed.push('description');
  if (data.type !== undefined && data.type !== existing.type) changed.push('type');
  if (data.value !== undefined && data.value !== existing.value) changed.push('value');
  if (data.scope !== undefined && data.scope !== existing.scope) changed.push('scope');
  if (data.minQty !== undefined && data.minQty !== existing.minQty) changed.push('minQty');
  if (data.branchId !== undefined && refs.branchId !== existing.branchId) changed.push('branchId');
  if (data.startsAt !== undefined && (data.startsAt ?? null)?.getTime() !== existing.startsAt?.getTime()) changed.push('startsAt');
  if (data.endsAt !== undefined && (data.endsAt ?? null)?.getTime() !== existing.endsAt?.getTime()) changed.push('endsAt');
  if (data.isActive !== undefined && data.isActive !== existing.isActive) changed.push('isActive');
  const categoryIdChanged = effScope === 'CATEGORY' && refs.categoryId !== existing.categoryId;
  const productIdChanged = effScope === 'PRODUCT' && refs.productId !== existing.productId;

  const updated = await db.promotion.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.description !== undefined ? { description: data.description ?? null } : {}),
      ...(data.type !== undefined ? { type: data.type } : {}),
      ...(data.value !== undefined ? { value: data.value } : {}),
      ...(data.scope !== undefined ? { scope: data.scope } : {}),
      // Scope refs are rewritten on every patch so switching scope clears stale refs.
      categoryId: effScope === 'CATEGORY' ? refs.categoryId : null,
      productId: effScope === 'PRODUCT' ? refs.productId : null,
      ...(data.minQty !== undefined ? { minQty: data.minQty } : {}),
      branchId: refs.branchId,
      ...(data.startsAt !== undefined ? { startsAt: data.startsAt ?? null } : {}),
      ...(data.endsAt !== undefined ? { endsAt: data.endsAt ?? null } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
  });

  await audit({
    orgId,
    branchId: updated.branchId,
    userId: ctx.user.id,
    action: 'promotion.updated',
    entityType: 'Promotion',
    entityId: id,
    meta: {
      name: updated.name,
      changed,
      ...(categoryIdChanged ? { categoryId: { from: existing.categoryId, to: refs.categoryId } } : {}),
      ...(productIdChanged ? { productId: { from: existing.productId, to: refs.productId } } : {}),
      ...(changed.includes('isActive') ? { isActive: { from: existing.isActive, to: updated.isActive } } : {}),
    },
  });

  return {
    id: updated.id,
    name: updated.name,
    isActive: updated.isActive,
    changed,
  };
});
