// Repent Enterprise — guest cart service (e-commerce Stage 3 → Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// Server-side, cookie-scoped carts for anonymous storefront visitors:
//   - The cart id lives in an opaque random token (httpOnly cookie). The
//     browser NEVER sends item data or prices — every read re-joins the cart
//     lines against the LIVE published catalog and recomputes prices + totals
//     server-side (the same projection invariants as the catalog API).
//   - Products that were unpublished/deactivated/went out of stock while in a
//     cart are kept but flagged available:false — the customer sees an honest
//     "no longer available" line, and order placement blocks on them (409
//     UNAVAILABLE_ITEMS) until they are removed.
//   - Limits: 50 lines per cart, quantity clamped 1–999 per line.
//   - Stale carts (90 days untouched) are pruned opportunistically on writes —
//     no cron needed; the table stays proportional to live shoppers.
// Task 56 — BUNDLES + FLASH PRICING:
//   - A cart line now references EITHER a published product (productId) OR a
//     published bundle (bundleId); bundle lines are slug-addressed as
//     `bundle:{slug}` so the one public mutation API keeps its single slug
//     field for both kinds (CartLine.kind tells the UI which).
//   - Bundle availability is the honest AND across its components: any
//     component unpublished/inactive (or all out of stock) → available:false.
//   - Product line prices are flash-aware: a LIVE sale price (that genuinely
//     beats the regular effective price) prices the line — recomputed on every
//     read, snapshotted at placement like every other storefront price.
// Task 57 — PRODUCTS PROMOTIONS: the owner's storewide promotions (Marketing →
//   Promotions) are previewed live on product lines — the BEST promo per line
//   wins with minQty honored, exactly the math POS checkout uses (and exactly
//   what placement snapshots). Flash-priced lines are excluded (the flash
//   price already carries the discount — no stacking) and so are bundle
//   lines (bundles are already deals). Lines below a promo's minQty carry a
//   hint (name + needed qty) so the UI can say "add 1 more to unlock …".
import { randomBytes } from 'crypto';
import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { flashPriceMap } from './catalog';
import { applicablePromotions, loadStorewidePromotionEngine, promotionLineDiscount } from './promotions';
import { bundleCartSlug, bundleSlugFromCartSlug, evaluateBundleLine, isBundleCartSlug, bundleStockFlags } from './bundles';

export const CART_COOKIE = 'shop_cart';
const CART_MAX_AGE_S = 90 * 24 * 60 * 60; // 90 days — "persistent" guest cart
export const MAX_CART_LINES = 50;
export const MAX_LINE_QTY = 999;
const STALE_CART_MS = 90 * 24 * 60 * 60 * 1000;

export function newCartToken(): string {
  return randomBytes(32).toString('hex');
}

export function setCartCookie(res: NextResponse, token: string) {
  res.cookies.set(CART_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: CART_MAX_AGE_S,
  });
}

/** Cart token from a route-handler request (or null when no cookie). */
export function cartTokenFromRequest(req: NextRequest): string | null {
  const v = req.cookies.get(CART_COOKIE)?.value;
  return v && /^[a-f0-9]{64}$/.test(v) ? v : null;
}

/** Cart token for server components (the shop pages read, never write). */
export async function cartTokenFromCookies(): Promise<string | null> {
  const store = await cookies();
  const v = store.get(CART_COOKIE)?.value;
  return v && /^[a-f0-9]{64}$/.test(v) ? v : null;
}

export type CartLine = {
  kind: 'product' | 'bundle'; // Task 56 — bundle lines address a /b/{slug} deal
  slug: string; // product slug, or `bundle:{slug}` for bundle lines
  name: string;
  brand: string | null;
  unit: string;
  imageUrl: string | null;
  unitPrice: number; // integer pesewas, server-computed
  quantity: number;
  lineTotal: number; // unitPrice * quantity
  available: boolean; // still published + active + in stock (bundles: ALL components)
  // Task 57 — live promotion preview (product lines only):
  promoDiscount?: number; // pesewas the customer saves on this line (minQty met)
  promoName?: string | null; // the winning promotion's name
  promoMinQty?: number | null; // an APPLICABLE promo whose minQty is NOT yet met (hint)
};

export type PublicCart = {
  lines: CartLine[];
  itemCount: number; // sum of quantities
  itemsTotal: number; // integer pesewas — ONLY still-purchasable lines
  unavailableCount: number; // lines flagged available:false
  // Task 57 — storewide promotion savings preview (aggregated by promo name):
  promotionDiscount: number; // pesewas — sum of applied line promo discounts
  promotions: { name: string; discount: number }[];
};

const EMPTY_CART: PublicCart = { lines: [], itemCount: 0, itemsTotal: 0, unavailableCount: 0, promotionDiscount: 0, promotions: [] };

/** Find the live cart row for a token (org-checked), or null. */
async function findCart(orgId: string, token: string) {
  return db.shopCart.findFirst({ where: { orgId, token }, select: { id: true, updatedAt: true } });
}

/** Load a cart's public projection — live catalog join, server-side pricing. */
export async function getCartByToken(orgId: string, token: string | null): Promise<PublicCart> {
  if (!token) return EMPTY_CART;
  const cart = await findCart(orgId, token);
  if (!cart) return EMPTY_CART;
  return projectCart(orgId, cart.id);
}

async function projectCart(orgId: string, cartId: string): Promise<PublicCart> {
  const rows = await db.shopCartItem.findMany({
    where: { cartId },
    orderBy: { createdAt: 'asc' },
    select: {
      quantity: true,
      product: {
        select: {
          id: true,
          name: true,
          brand: true,
          unit: true,
          retailPrice: true,
          imageUrl: true,
          isActive: true,
          trackStock: true,
          categoryId: true, // Task 57 — promotion scope matching (subtree-aware)
          ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
        },
      },
      bundle: {
        select: {
          id: true,
          name: true,
          price: true,
          imageUrl: true,
          published: true,
          isActive: true,
          slug: true,
          hasOwnStock: true,
          components: {
            select: {
              qty: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  isActive: true,
                  trackStock: true,
                  ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
                },
              },
            },
          },
        },
      },
    },
  });

  // One batched stock read for BOTH kinds: cart products + bundle components.
  const allProductIds = [
    ...rows.filter((r) => r.product).map((r) => r.product!.id),
    ...rows.filter((r) => r.bundle).flatMap((r) => r.bundle!.components.map((c) => c.product.id)),
  ];
  const stock = await bundleStockFlags(allProductIds);
  const flash = await flashPriceMap(orgId, rows.filter((r) => r.product).map((r) => r.product!.id));
  // Task 57 — one engine load covers every line (storewide live promos +
  // category closures). Cheap: one promos read + one categories read.
  const promoEngine = await loadStorewidePromotionEngine(orgId);

  const lines: CartLine[] = [];
  for (const r of rows) {
    if (r.bundle) {
      // Task 56 — bundle line. Unavailable bundles keep an honest named line
      // (the customer can still adjust/remove them like any other line).
      const ev = evaluateBundleLine(r.bundle, stock);
      if (!ev) {
        lines.push({
          kind: 'bundle',
          slug: r.bundle.slug ? bundleCartSlug(r.bundle.slug) : '',
          name: r.bundle.name,
          brand: null,
          unit: 'bundle',
          imageUrl: r.bundle.imageUrl,
          unitPrice: 0,
          quantity: r.quantity,
          lineTotal: 0,
          available: false,
        });
        continue;
      }
      lines.push({
        kind: 'bundle',
        slug: bundleCartSlug(ev.slug),
        name: r.bundle.name,
        brand: null,
        unit: 'bundle',
        imageUrl: ev.imageUrl,
        unitPrice: ev.unitPrice,
        quantity: r.quantity,
        lineTotal: ev.unitPrice * r.quantity,
        available: ev.inStock,
      });
      continue;
    }

    const p = r.product;
    if (!p) continue; // defensive: every row is exactly one of the two kinds
    const settings = p.ecommerceSettings;
    if (!settings?.published || !settings.slug || !p.isActive) {
      // No longer published/active — keep an honest unavailable line ONLY if
      // we can still name it; else drop it silently (product gone hard).
      lines.push({
        kind: 'product',
        slug: settings?.slug ?? '',
        name: p.name,
        brand: p.brand,
        unit: p.unit,
        imageUrl: p.imageUrl,
        unitPrice: 0,
        quantity: r.quantity,
        lineTotal: 0,
        available: false,
      });
      continue;
    }
    const inStock = p.trackStock ? (stock.get(p.id) ?? false) : true;
    // Task 56 — flash-aware pricing: a live sale price that genuinely beats
    // the regular effective price wins (same rule as the catalogue).
    const regular = settings.onlinePriceOverride ?? p.retailPrice;
    const f = flash.get(p.id);
    const flashed = !!(f && f.salePrice < regular);
    const unitPrice = flashed ? f!.salePrice : regular;
    // Task 57 — live promotion preview (product lines only): the best
    // storewide promo for this line, minQty honored, EXACTLY the math
    // placement snapshots. Flash-priced lines are excluded (no stacking).
    let promoDiscount: number | undefined;
    let promoName: string | null | undefined;
    let promoMinQty: number | null | undefined;
    if (promoEngine.promos.length > 0 && !flashed) {
      const applicable = applicablePromotions(promoEngine, { id: p.id, categoryId: p.categoryId });
      if (applicable.length > 0) {
        const best = promotionLineDiscount(applicable, r.quantity, unitPrice);
        if (best && best.discount > 0) {
          promoDiscount = best.discount;
          promoName = best.name;
        } else {
          // No promo applied at this qty — but if one WOULD apply at a higher
          // qty, hint the customer with the cheapest unlock (best potential).
          let hint: { name: string; minQty: number; potential: number } | null = null;
          for (const pr of applicable) {
            if (r.quantity >= (pr.minQty ?? 1)) continue;
            const potential =
              pr.type === 'PERCENT'
                ? Math.round((unitPrice * pr.minQty * pr.value) / 10000)
                : pr.value * pr.minQty;
            if (potential > 0 && (!hint || potential > hint.potential)) {
              hint = { name: pr.name, minQty: pr.minQty, potential };
            }
          }
          if (hint) {
            promoName = hint.name;
            promoMinQty = hint.minQty;
          }
        }
      }
    }
    lines.push({
      kind: 'product',
      slug: settings.slug,
      name: p.name,
      brand: p.brand,
      unit: p.unit,
      imageUrl: p.imageUrl,
      unitPrice,
      quantity: r.quantity,
      lineTotal: unitPrice * r.quantity,
      available: inStock,
      ...(promoDiscount !== undefined ? { promoDiscount, promoName } : promoName !== undefined ? { promoName, promoMinQty } : {}),
    });
  }

  const purchasable = lines.filter((l) => l.available);
  // Task 57 — aggregate the applied promotion savings per promo name for the
  // cart + checkout summaries (the discount itself lives on each line).
  const promoTotals = new Map<string, number>();
  for (const l of purchasable) {
    if (l.promoDiscount && l.promoDiscount > 0 && l.promoName) {
      promoTotals.set(l.promoName, (promoTotals.get(l.promoName) ?? 0) + l.promoDiscount);
    }
  }
  return {
    lines,
    itemCount: purchasable.reduce((n, l) => n + l.quantity, 0),
    itemsTotal: purchasable.reduce((n, l) => n + l.lineTotal, 0),
    unavailableCount: lines.length - purchasable.length,
    promotionDiscount: [...promoTotals.values()].reduce((n, d) => n + d, 0),
    promotions: [...promoTotals.entries()].map(([name, discount]) => ({ name, discount })),
  };
}

/** Resolve a published product by slug for cart mutations (org-checked). */
export async function findPurchasableBySlug(orgId: string, slug: string) {
  const row = await db.ecommerceProductSettings.findFirst({
    where: { orgId, slug, published: true, product: { isActive: true } },
    select: {
      onlinePriceOverride: true,
      product: { select: { id: true, name: true, trackStock: true } },
    },
  });
  return row ?? null;
}

/** Resolve a published bundle by its CART slug (`bundle:{slug}`). */
export async function findPurchasableBundleBySlug(orgId: string, cartSlug: string) {
  if (!isBundleCartSlug(cartSlug)) return null;
  const row = await db.bundle.findFirst({
    where: {
      orgId,
      slug: bundleSlugFromCartSlug(cartSlug),
      isActive: true,
      published: true,
      hasOwnStock: false,
    },
    select: { id: true },
  });
  return row ?? null;
}

/**
 * Mutation entry: loads (or creates) the visitor's cart. Returns the token to
 * set as a cookie when a NEW cart was minted (null when reusing an existing
 * one). Mutations MUST route through here so a cart can never be created by
 * a read. Throws ApiError for catalog-invalid references.
 */
export async function ensureCart(
  orgId: string,
  token: string | null
): Promise<{ cartId: string; token: string; isNew: boolean }> {
  if (token) {
    const existing = await findCart(orgId, token);
    if (existing) return { cartId: existing.id, token, isNew: false };
  }
  const t = newCartToken();
  const cart = await db.shopCart.create({ data: { orgId, token: t }, select: { id: true } });
  // Opportunistic stale-cart pruning — bounded, indexed, on the write path.
  await db.shopCart.deleteMany({
    where: { orgId, updatedAt: { lt: new Date(Date.now() - STALE_CART_MS) } },
  });
  return { cartId: cart.id, token: t, isNew: true };
}

async function countLines(cartId: string): Promise<boolean> {
  const lineCount = await db.shopCartItem.count({ where: { cartId } });
  if (lineCount >= MAX_CART_LINES) {
    throw new ApiError(400, 'CART_FULL', `A cart can hold at most ${MAX_CART_LINES} different items.`);
  }
  return true;
}

/** Add quantity of a published product or bundle (slug-addressed) to the cart. */
export async function addToCart(
  orgId: string,
  cartId: string,
  slug: string,
  quantity: number
): Promise<PublicCart> {
  const qty = Math.min(MAX_LINE_QTY, Math.max(1, Math.floor(quantity)));

  if (isBundleCartSlug(slug)) {
    const bundle = await findPurchasableBundleBySlug(orgId, slug);
    if (!bundle) throw new ApiError(404, 'BUNDLE_NOT_FOUND', 'That bundle is not available on the online shop.');

    const existing = await db.shopCartItem.findUnique({
      where: { cartId_bundleId: { cartId, bundleId: bundle.id } },
      select: { id: true, quantity: true },
    });

    if (existing) {
      await db.shopCartItem.update({
        where: { id: existing.id },
        data: { quantity: Math.min(MAX_LINE_QTY, existing.quantity + qty) },
      });
    } else {
      await countLines(cartId);
      await db.shopCartItem.create({
        data: { cartId, bundleId: bundle.id, quantity: qty },
      });
    }
    await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
    return projectCart(orgId, cartId);
  }

  const product = await findPurchasableBySlug(orgId, slug);
  if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'That product is not available on the online shop.');

  const existing = await db.shopCartItem.findUnique({
    where: { cartId_productId: { cartId, productId: product.product.id } },
    select: { id: true, quantity: true },
  });

  if (existing) {
    await db.shopCartItem.update({
      where: { id: existing.id },
      data: { quantity: Math.min(MAX_LINE_QTY, existing.quantity + qty) },
    });
  } else {
    await countLines(cartId);
    await db.shopCartItem.create({
      data: { cartId, productId: product.product.id, quantity: qty },
    });
  }
  await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  return projectCart(orgId, cartId);
}

/** Set a line's quantity directly (slug-addressed). qty<=0 removes the line. */
export async function updateCartLine(
  orgId: string,
  cartId: string,
  slug: string,
  quantity: number
): Promise<PublicCart> {
  const qty = Math.floor(quantity);

  if (isBundleCartSlug(slug)) {
    // Published bundle → direct reference. Unpublished-while-in-cart lines can
    // still be adjusted (to 0 = removed) by resolving the slug among the cart's
    // own bundles — customers must be able to clear an unavailable line.
    let bundleId: string | null | undefined = (await db.bundle.findFirst({ where: { orgId, slug: bundleSlugFromCartSlug(slug) }, select: { id: true } }))?.id;
    if (!bundleId) {
      const inCart = await db.shopCartItem.findFirst({
        where: { cartId, bundle: { slug: bundleSlugFromCartSlug(slug) } },
        select: { bundleId: true },
      });
      bundleId = inCart?.bundleId ?? null;
    }
    if (!bundleId) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');

    if (qty <= 0) {
      await db.shopCartItem.deleteMany({ where: { cartId, bundleId } });
    } else {
      const updated = await db.shopCartItem.updateMany({
        where: { cartId, bundleId },
        data: { quantity: Math.min(MAX_LINE_QTY, qty) },
      });
      if (updated.count === 0) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');
    }
    await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
    return projectCart(orgId, cartId);
  }

  // Published product → direct reference. Unpublished-while-in-cart lines can
  // still be adjusted (to 0 = removed) by resolving the slug among the cart's
  // own products — customers must be able to clear an unavailable line.
  let productId: string | undefined = (await findPurchasableBySlug(orgId, slug))?.product.id;
  if (!productId) {
    const inCart = await db.product.findFirst({
      where: {
        ecommerceSettings: { slug },
        shopCartItems: { some: { cartId } },
      },
      select: { id: true },
    });
    productId = inCart?.id;
  }
  if (!productId) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');

  if (qty <= 0) {
    await db.shopCartItem.deleteMany({ where: { cartId, productId } });
  } else {
    const updated = await db.shopCartItem.updateMany({
      where: { cartId, productId },
      data: { quantity: Math.min(MAX_LINE_QTY, qty) },
    });
    if (updated.count === 0) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');
  }
  await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  return projectCart(orgId, cartId);
}

/** Remove one line (slug) or clear the whole cart (clear=true). */
export async function removeFromCart(orgId: string, cartId: string, slug: string | null, clear: boolean): Promise<PublicCart> {
  if (clear) {
    await db.shopCartItem.deleteMany({ where: { cartId } });
  } else if (slug) {
    if (isBundleCartSlug(slug)) {
      const bundle = await db.bundle.findFirst({
        where: { orgId, slug: bundleSlugFromCartSlug(slug) },
        select: { id: true },
      });
      if (!bundle) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');
      const removed = await db.shopCartItem.deleteMany({ where: { cartId, bundleId: bundle.id } });
      if (removed.count === 0) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');
    } else {
      const product = await db.product.findFirst({
        where: { ecommerceSettings: { slug } },
        select: { id: true },
      });
      if (!product) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');
      const removed = await db.shopCartItem.deleteMany({ where: { cartId, productId: product.id } });
      if (removed.count === 0) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That item is not in your cart.');
    }
  } else {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Nothing to remove.');
  }
  await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  return projectCart(orgId, cartId);
}
