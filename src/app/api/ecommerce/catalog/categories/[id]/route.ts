// Repent Enterprise — admin category publish upsert (ecommerce.catalog.manage).
// Publish/unpublish a category for storefront navigation + sort order +
// browse slug (Stage 2). Audited. Product visibility is decided by each
// product's own publish flag.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { upsertCategoryPublish } from '@/lib/ecommerce/catalog';

const patchSchema = z.object({
  published: z.boolean().optional(),
  slug: z.string().trim().max(120).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
});

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const categoryId = ctx.params.id ?? '';
  const data = validate(patchSchema, ctx.body);
  if (Object.keys(data).length === 0) {
    return { updated: false };
  }

  const saved = await upsertCategoryPublish(orgId, categoryId, data);

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.category.publish.updated',
    entityType: 'EcommerceCategorySettings',
    entityId: saved.id,
    meta: { categoryId, published: saved.published, sortOrder: saved.sortOrder, slug: saved.slug },
  });

  return { updated: true, published: saved.published, sortOrder: saved.sortOrder, slug: saved.slug };
});
