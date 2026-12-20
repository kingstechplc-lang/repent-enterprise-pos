// Repent Enterprise — admin SHOP BUNDLE item API (Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// PATCH  (ecommerce.catalog.manage) — partial update (name, price, copy,
//        slug, publish toggle, components replace-all). Same bounds as
//        creation; the slug mints from the name on first publish.
// DELETE (ecommerce.catalog.manage) — remove the bundle. Placed orders keep
//        their snapshotted name/price lines forever; open guest carts drop
//        their bundle lines (cascade) and re-price on the next read.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';
import { upsertShopBundle } from '@/lib/ecommerce/bundles';

const componentSchema = z.object({
  productId: z.string().min(1),
  qty: z.coerce.number().int().min(1).max(1000),
});

export const bundlePatchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  price: z.coerce.number().int().min(1).max(1_000_000_000).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  onlineDescription: z.string().trim().max(1000).optional().nullable(),
  imageUrl: z.string().trim().max(500).optional().nullable(),
  seoTitle: z.string().trim().max(200).optional().nullable(),
  seoDescription: z.string().trim().max(300).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  published: z.boolean().optional(),
  slug: z.string().trim().max(120).optional().nullable(),
  components: z.array(componentSchema).min(1).max(50).optional(),
});

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const data = validate(bundlePatchSchema, ctx.body);

  const existing = await db.bundle.findFirst({ where: { id, orgId }, select: { id: true, name: true, price: true, components: { select: { productId: true, qty: true, product: { select: { retailPrice: true, ecommerceSettings: { select: { onlinePriceOverride: true } } } } } } } });
  if (!existing) throw new ApiError(404, 'BUNDLE_NOT_FOUND', 'That bundle was not found.');

  // Merge the patch with the CURRENT state so upsertShopBundle's validations
  // always judge the complete, resulting bundle (not the delta alone).
  const currentSum = existing.components.reduce(
    (n, c) => n + c.qty * (c.product.ecommerceSettings?.onlinePriceOverride ?? c.product.retailPrice),
    0
  );
  const merged = {
    name: data.name ?? existing.name,
    price: data.price ?? existing.price,
  };
  void currentSum; // (the service recomputes; kept for the audit trail below)

  const bundle = await upsertShopBundle(orgId, id, {
    ...merged,
    description: data.description !== undefined ? data.description : undefined,
    onlineDescription: data.onlineDescription !== undefined ? data.onlineDescription : undefined,
    imageUrl: data.imageUrl !== undefined ? data.imageUrl : undefined,
    seoTitle: data.seoTitle !== undefined ? data.seoTitle : undefined,
    seoDescription: data.seoDescription !== undefined ? data.seoDescription : undefined,
    sortOrder: data.sortOrder,
    published: data.published,
    slug: data.slug !== undefined ? data.slug : undefined,
    components: data.components,
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.bundle.updated',
    entityType: 'Bundle',
    entityId: id,
    meta: {
      name: bundle.name,
      changed: Object.keys(data).filter((k) => (data as Record<string, unknown>)[k] !== undefined),
      published: bundle.published,
    },
  });

  return bundle;
});

export const DELETE = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const existing = await db.bundle.findFirst({ where: { id, orgId }, select: { id: true, name: true } });
  if (!existing) throw new ApiError(404, 'BUNDLE_NOT_FOUND', 'That bundle was not found.');

  // Placed orders keep their snapshot lines (ShopOrderItem has no bundle FK);
  // open guest-cart lines die with the bundle (cascade) and re-read honestly.
  await db.bundle.delete({ where: { id } });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.bundle.deleted',
    entityType: 'Bundle',
    entityId: id,
    meta: { name: existing.name },
  });

  return { deleted: true, name: existing.name };
});
