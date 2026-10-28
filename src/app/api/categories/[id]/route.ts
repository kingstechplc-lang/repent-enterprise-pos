// Repent Enterprise — update a category (name/description/isActive) with deactivation guard.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

export const PATCH = route({ permission: 'categories.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const schema = z.object({
    name: z.string().trim().min(1, 'Name is required.').max(100, 'Name must be at most 100 characters.').optional(),
    description: optStr(500),
    isActive: z.boolean().optional(),
  });
  const input = validate(schema, ctx.body);

  const existing = await db.category.findUnique({ where: { id } });
  if (!existing || existing.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Category not found.');

  const changed: Record<string, unknown> = {};

  // Rename: must stay unique within the same parent.
  if (input.name !== undefined && input.name !== existing.name) {
    const duplicate = await db.category.findFirst({
      where: { orgId, name: input.name, parentId: existing.parentId, id: { not: id } },
    });
    if (duplicate) {
      throw new ApiError(409, 'DUPLICATE', `A category named "${input.name}" already exists${existing.parentId ? ' under this parent' : ''}.`);
    }
    changed.name = { from: existing.name, to: input.name };
  }

  // Deactivation guard: no assigned products and no subcategories (children of an inactive
  // parent would be unreachable in the catalog tree).
  if (input.isActive === false && existing.isActive) {
    const [productCount, childCount] = await Promise.all([
      db.product.count({ where: { categoryId: id, orgId } }),
      db.category.count({ where: { parentId: id } }),
    ]);
    if (productCount > 0) {
      throw new ApiError(409, 'CATEGORY_IN_USE', `${productCount} product${productCount === 1 ? ' is' : 's are'} assigned to "${existing.name}". Reassign them to another category first.`);
    }
    if (childCount > 0) {
      throw new ApiError(409, 'CATEGORY_IN_USE', `"${existing.name}" has ${childCount} subcategor${childCount === 1 ? 'y' : 'ies'}. Deactivate or move them first.`);
    }
    changed.isActive = { from: true, to: false };
  } else if (input.isActive === true && !existing.isActive) {
    changed.isActive = { from: false, to: true };
  }

  if (input.description !== undefined && input.description !== existing.description) {
    changed.description = { from: existing.description, to: input.description ?? null };
  }

  if (Object.keys(changed).length === 0) {
    return { id, changed: [] };
  }

  const updated = await db.category.update({
    where: { id },
    data: {
      ...(changed.name !== undefined ? { name: input.name! } : {}),
      ...(changed.description !== undefined ? { description: input.description ?? null } : {}),
      ...(changed.isActive !== undefined ? { isActive: input.isActive! } : {}),
    },
  });

  await audit({
    orgId, userId: ctx.user.id, action: 'category.updated', entityType: 'Category', entityId: id,
    meta: { changed: Object.keys(changed) },
  });
  return { id: updated.id, name: updated.name, isActive: updated.isActive, changed: Object.keys(changed) };
});
