// Repent Enterprise — online product gallery management (e-commerce Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
// Multi-image wiring for the Stage 1 pluggable image storage: gallery rows are
// ImageAssets attached to a product (productId + sortOrder). Product.imageUrl
// remains the COVER (unchanged Stage 1 behaviour everywhere else in the POS);
// the storefront renders cover first, then gallery order.
//
// Honesty notes that shape this file:
//   - Removing an image deletes the ImageAsset bookkeeping row. For the
//     DATABASE provider the bytes live in that row, so they are gone; for
//     VERCEL_BLOB / CLOUDINARY the bytes remain in the provider bucket (this
//     program deliberately has no provider-delete path) — callers surface
//     that honestly rather than pretending storage shrank.
//   - All mutations validate org + product + ownership; a gallery asset can
//     never be steered onto another org's product.
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';

export interface GalleryItem {
  id: string;
  url: string;
  filename: string;
  mime: string;
  size: number;
  sortOrder: number;
  isCover: boolean;
  createdAt: Date;
}

async function requireProduct(orgId: string, productId: string) {
  const product = await db.product.findFirst({
    where: { id: productId, orgId },
    select: { id: true, name: true, imageUrl: true, isActive: true },
  });
  if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found in this organisation.');
  return product;
}

function requireAsset(productId: string, assetId: string) {
  return (async () => {
    const asset = await db.imageAsset.findUnique({ where: { id: assetId } });
    if (!asset || asset.productId !== productId) {
      throw new ApiError(404, 'IMAGE_NOT_IN_GALLERY', 'That image is not part of this product\'s online gallery.');
    }
    return asset;
  })();
}

/** Attach a freshly stored asset to a product's gallery (called by the upload
 *  route after storeImage succeeded). Auto-cover when the product has none. */
export async function attachProductImage(orgId: string, productId: string, asset: { id: string; url: string }) {
  const product = await requireProduct(orgId, productId);

  const last = await db.imageAsset.findFirst({
    where: { productId },
    orderBy: [{ sortOrder: 'desc' }, { createdAt: 'desc' }],
    select: { sortOrder: true },
  });
  const sortOrder = (last?.sortOrder ?? -1) + 1;

  await db.imageAsset.update({ where: { id: asset.id }, data: { productId, sortOrder } });

  // First-ever image → also becomes the cover so cards/grids light up immediately.
  let autoCover = false;
  if (!product.imageUrl) {
    await db.product.update({ where: { id: productId }, data: { imageUrl: asset.url } });
    autoCover = true;
  }
  return { sortOrder, autoCover };
}

/** Gallery listing for the publishing UI (cover flag computed, never stored). */
export async function listProductGallery(orgId: string, productId: string) {
  const product = await requireProduct(orgId, productId);
  const rows = await db.imageAsset.findMany({
    where: { productId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, url: true, filename: true, mime: true, size: true, sortOrder: true, createdAt: true },
  });
  const items: GalleryItem[] = rows.map((r) => ({ ...r, isCover: !!product.imageUrl && r.url === product.imageUrl }));
  return { coverUrl: product.imageUrl, items };
}

/** Explicit order for (a subset of) the gallery; ids not mentioned keep their
 *  relative order after the ones that are. Any foreign id is rejected loudly. */
export async function reorderProductGallery(orgId: string, productId: string, order: string[]) {
  await requireProduct(orgId, productId);
  const all = await db.imageAsset.findMany({
    where: { productId },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  const known = new Set(all.map((a) => a.id));
  const foreign = order.find((id) => !known.has(id));
  if (foreign) throw new ApiError(400, 'IMAGE_NOT_IN_GALLERY', 'The new order references an image that is not part of this product\'s gallery.');

  const rest = all.filter((a) => !order.includes(a.id)).map((a) => a.id);
  const finalOrder = [...order, ...rest];
  await db.$transaction(finalOrder.map((id, index) => db.imageAsset.update({ where: { id }, data: { sortOrder: index } })));
  return { order: finalOrder };
}

/** Promote a gallery asset to the product cover (Product.imageUrl — the hot
 *  row's only change, same field the POS products form manages). */
export async function setGalleryCover(orgId: string, productId: string, assetId: string) {
  await requireProduct(orgId, productId);
  const asset = await requireAsset(productId, assetId);
  await db.product.update({ where: { id: productId }, data: { imageUrl: asset.url } });
  return { coverUrl: asset.url };
}

/** Remove an image from the gallery. If it was the cover, the next remaining
 *  gallery image takes over (or the product is left cover-less, honestly). */
export async function detachProductImage(orgId: string, productId: string, assetId: string) {
  const product = await requireProduct(orgId, productId);
  const asset = await requireAsset(productId, assetId);

  await db.imageAsset.delete({ where: { id: asset.id } });

  let coverUrl = product.imageUrl;
  if (product.imageUrl === asset.url) {
    const next = await db.imageAsset.findFirst({
      where: { productId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { url: true },
    });
    coverUrl = next?.url ?? null;
    await db.product.update({ where: { id: productId }, data: { imageUrl: coverUrl } });
  }
  return { coverUrl, removedUrl: asset.url, provider: asset.provider };
}
