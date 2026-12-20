// Repent Enterprise — admin product publish upsert (ecommerce.catalog.manage).
// One PATCH per product: set published/featured/slug/online copy/online price
// override/sort order. Validates org, activity, slug shape + uniqueness and
// price override; publishes never touch the hot Product row. Audited.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import { upsertProductPublish } from '@/lib/ecommerce/catalog';

const patchSchema = z.object({
  published: z.boolean().optional(),
  featured: z.boolean().optional(),
  slug: z.string().trim().max(120).nullable().optional(),
  onlineDescription: z.string().trim().max(4000).nullable().optional(),
  onlinePriceOverride: z.number().int().min(0).nullable().optional(),
  seoTitle: z.string().trim().max(200).nullable().optional(),
  seoDescription: z.string().trim().max(400).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
});

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const productId = ctx.params.id ?? '';
  const data = validate(patchSchema, ctx.body);
  if (Object.keys(data).length === 0) {
    return { updated: false };
  }

  const saved = await upsertProductPublish(orgId, productId, data);

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.product.publish.updated',
    entityType: 'EcommerceProductSettings',
    entityId: saved.id,
    meta: {
      productId,
      slug: saved.slug,
      published: saved.published,
      featured: saved.featured,
      onlinePriceOverride: saved.onlinePriceOverride,
      sortOrder: saved.sortOrder,
    },
  });

  return {
    updated: true,
    settings: {
      published: saved.published,
      featured: saved.featured,
      slug: saved.slug,
      onlineDescription: saved.onlineDescription,
      onlinePriceOverride: saved.onlinePriceOverride,
      seoTitle: saved.seoTitle,
      seoDescription: saved.seoDescription,
      sortOrder: saved.sortOrder,
    },
  };
});
