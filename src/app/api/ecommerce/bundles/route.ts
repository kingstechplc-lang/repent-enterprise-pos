// Repent Enterprise — admin SHOP BUNDLES API (Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// GET  (ecommerce.catalog.view)   — every bundle of this org with its
//       storefront publish state, live component sum and per-component rows
//       (storefront-safe fields only — no cost/margin here; the POS bundle
//       API remains the operational surface for those).
// POST (ecommerce.catalog.manage) — create a bundle for the online shop:
//       name/price/copy/components (+ publish). Component-based only
//       (hasOwnStock stays the honest POS limitation).
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, audit } from '@/lib/api';
import { listAdminShopBundles, upsertShopBundle } from '@/lib/ecommerce/bundles';

const componentSchema = z.object({
  productId: z.string().min(1, 'Component product is required.'),
  qty: z.coerce.number().int().min(1, 'Component quantity must be at least 1.').max(1000, 'Component quantity is too large.'),
});

// NOTE: module-local — Next.js route files may only export handlers.
const bundleCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  price: z.coerce.number().int().min(1).max(1_000_000_000),
  description: z.string().trim().max(500).optional().nullable(),
  onlineDescription: z.string().trim().max(1000).optional().nullable(),
  imageUrl: z.string().trim().max(500).optional().nullable(),
  seoTitle: z.string().trim().max(200).optional().nullable(),
  seoDescription: z.string().trim().max(300).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  published: z.boolean().optional(),
  slug: z.string().trim().max(120).optional().nullable(),
  components: z.array(componentSchema).min(1).max(50),
});

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const items = await listAdminShopBundles(orgId);
  return { items };
});

export const POST = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(bundleCreateSchema, ctx.body);

  const bundle = await upsertShopBundle(orgId, null, {
    name: data.name,
    price: data.price,
    description: data.description ?? undefined,
    onlineDescription: data.onlineDescription ?? undefined,
    imageUrl: data.imageUrl ?? undefined,
    seoTitle: data.seoTitle ?? undefined,
    seoDescription: data.seoDescription ?? undefined,
    sortOrder: data.sortOrder,
    published: data.published,
    slug: data.slug ?? undefined,
    components: data.components,
  });

  // Component sum AFTER the write (for the toast + audit honesty).
  const components = await db.bundleComponent.findMany({
    where: { bundleId: bundle.id },
    select: { qty: true, product: { select: { retailPrice: true, ecommerceSettings: { select: { onlinePriceOverride: true } } } } },
  });
  const componentSum = components.reduce((n, c) => n + c.qty * (c.product.ecommerceSettings?.onlinePriceOverride ?? c.product.retailPrice), 0);

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.bundle.created',
    entityType: 'Bundle',
    entityId: bundle.id,
    meta: {
      name: bundle.name,
      price: data.price,
      componentSum,
      published: bundle.published,
      slug: bundle.slug,
      componentCount: data.components.length,
    },
  });

  return bundle;
});
