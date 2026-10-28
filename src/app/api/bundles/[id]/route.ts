// Repent Enterprise — bundle detail: update name/price/isActive.
// Component composition is fixed at creation (deactivate + recreate to change it);
// stock-owning bundles remain unsupported. No DELETE — deactivate instead.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const patchSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120).optional(),
  price: z.number().int('Price must be an integer amount of pesewas.').min(1, 'Bundle price must be greater than zero.').max(1_000_000_000, 'Price is too large.').optional(),
  description: optStr(500).optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'promotions.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const existing = await db.bundle.findUnique({ where: { id }, include: { components: { include: { product: { select: { costPrice: true } } } } } });
  if (!existing || existing.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Bundle not found.');

  const data = validate(patchSchema, ctx.body);

  // SKU uniqueness guard when renaming would collide is not needed (no sku edits),
  // but keep price sanity relative to component cost informational only — manager decides.
  const changed: string[] = [];
  if (data.name !== undefined && data.name !== existing.name) changed.push('name');
  if (data.price !== undefined && data.price !== existing.price) changed.push('price');
  if (data.description !== undefined && (data.description ?? null) !== existing.description) changed.push('description');
  if (data.isActive !== undefined && data.isActive !== existing.isActive) changed.push('isActive');

  const updated = await db.bundle.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.price !== undefined ? { price: data.price } : {}),
      ...(data.description !== undefined ? { description: data.description ?? null } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
    include: { components: { include: { product: { select: { costPrice: true } } } } },
  });

  const componentCost = updated.components.reduce((sum, c) => sum + c.qty * c.product.costPrice, 0);

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'bundle.updated',
    entityType: 'Bundle',
    entityId: id,
    meta: {
      name: updated.name,
      changed,
      ...(changed.includes('price') ? { price: { from: existing.price, to: updated.price } } : {}),
      ...(changed.includes('isActive') ? { isActive: { from: existing.isActive, to: updated.isActive } } : {}),
      componentCost,
      margin: updated.price - componentCost,
    },
  });

  return {
    id: updated.id,
    name: updated.name,
    price: updated.price,
    isActive: updated.isActive,
    margin: updated.price - componentCost,
    changed,
  };
});
