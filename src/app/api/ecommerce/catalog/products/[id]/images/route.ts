// Repent Enterprise — online product gallery management (e-commerce Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
//   GET    (ecommerce.catalog.view) — the product's gallery + cover flag.
//   PATCH  (products.update)        — reorder the gallery ({order:[assetId…]})
//                                     or promote an image to cover
//                                     ({coverAssetId}). Cover changes write
//                                     Product.imageUrl — the same field the POS
//                                     products form manages, so the permission
//                                     is the products-form one, honestly.
//   DELETE (products.update)        — remove one gallery image (?assetId=).
//                                     DATABASE-provider bytes die with the row;
//                                     external-provider bytes remain in the
//                                     bucket (no provider-delete path) — the
//                                     response says so, callers never pretend.
import { z } from 'zod';
import { route, validate, audit } from '@/lib/api';
import {
  listProductGallery,
  reorderProductGallery,
  setGalleryCover,
  detachProductImage,
} from '@/lib/ecommerce/product-images';

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  return listProductGallery(ctx.user.orgId!, ctx.params.id ?? '');
});

const patchSchema = z.union([
  z.object({ order: z.array(z.string().min(1)).min(1).max(60) }),
  z.object({ coverAssetId: z.string().min(1) }),
]);

export const PATCH = route({ permission: 'products.update' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const productId = ctx.params.id ?? '';
  const data = validate(patchSchema, ctx.body);

  if ('coverAssetId' in data) {
    const r = await setGalleryCover(orgId, productId, data.coverAssetId);
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'ecommerce.product.image.cover',
      entityType: 'Product',
      entityId: productId,
      meta: { assetId: data.coverAssetId },
    });
    return { updated: true, coverUrl: r.coverUrl };
  }

  const r = await reorderProductGallery(orgId, productId, data.order);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.product.image.reorder',
    entityType: 'Product',
    entityId: productId,
    meta: { count: r.order.length },
  });
  return { updated: true, order: r.order };
});

export const DELETE = route({ permission: 'products.update' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const productId = ctx.params.id ?? '';
  const assetId = ctx.searchParams.get('assetId') ?? '';
  if (!assetId) {
    return { deleted: false, error: 'ASSET_ID_REQUIRED' };
  }

  const r = await detachProductImage(orgId, productId, assetId);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.product.image.removed',
    entityType: 'Product',
    entityId: productId,
    meta: { assetId, provider: r.provider, bytesDeleted: r.provider === 'DATABASE' },
  });
  return {
    deleted: true,
    coverUrl: r.coverUrl,
    // Honest: only the DATABASE provider's bytes die with the row.
    externalBytesRetained: r.provider !== 'DATABASE',
  };
});
