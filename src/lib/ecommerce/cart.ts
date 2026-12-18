// Repent Enterprise — guest cart service (e-commerce Stage 3).
// Developed and Powered by KINGTECH PLC.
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
import { randomBytes } from 'crypto';
import { cookies } from 'next/headers';
import type { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';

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
  productId: string;
  slug: string;
  name: string;
  brand: string | null;
  unit: string;
  imageUrl: string | null;
  unitPrice: number; // integer pesewas, server-computed
  quantity: number;
  lineTotal: number; // unitPrice * quantity
  available: boolean; // still published + active + in stock
};

export type PublicCart = {
  lines: CartLine[];
  itemCount: number; // sum of quantities
  itemsTotal: number; // integer pesewas — ONLY still-purchasable lines
  unavailableCount: number; // lines flagged available:false
};

const EMPTY_CART: PublicCart = { lines: [], itemCount: 0, itemsTotal: 0, unavailableCount: 0 };

/** Find the live cart row for a token (org-checked), or null. */
async function findCart(orgId: string, token: string) {
  return db.shopCart.findFirst({ where: { orgId, token }, select: { id: true, updatedAt: true } });
}

/** Load a cart's public projection — live catalog join, server-side pricing. */
export async function getCartByToken(orgId: string, token: string | null): Promise<PublicCart> {
  if (!token) return EMPTY_CART;
  const cart = await findCart(orgId, token);
  if (!cart) return EMPTY_CART;
  return projectCart(cart.id);
}

async function projectCart(cartId: string): Promise<PublicCart> {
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
          ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
        },
      },
    },
  });

  const ids = rows.map((r) => r.product.id);
  const sums = ids.length
    ? await db.inventoryBalance.groupBy({ by: ['productId'], where: { productId: { in: ids } }, _sum: { quantity: true, reserved: true } })
    : [];
  const stock = new Map(sums.map((s) => [s.productId, (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0]));

  const lines: CartLine[] = [];
  for (const r of rows) {
    const p = r.product;
    const settings = p.ecommerceSettings;
    if (!settings?.published || !settings.slug || !p.isActive) {
      // No longer published/active — keep an honest unavailable line ONLY if
      // we can still name it; else drop it silently (product gone hard).
      lines.push({
        productId: p.id,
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
    const unitPrice = settings.onlinePriceOverride ?? p.retailPrice;
    lines.push({
      productId: p.id,
      slug: settings.slug,
      name: p.name,
      brand: p.brand,
      unit: p.unit,
      imageUrl: p.imageUrl,
      unitPrice,
      quantity: r.quantity,
      lineTotal: unitPrice * r.quantity,
      available: inStock,
    });
  }

  const purchasable = lines.filter((l) => l.available);
  return {
    lines,
    itemCount: purchasable.reduce((n, l) => n + l.quantity, 0),
    itemsTotal: purchasable.reduce((n, l) => n + l.lineTotal, 0),
    unavailableCount: lines.length - purchasable.length,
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

/** Add quantity of a published product (slug-addressed) to the cart. */
export async function addToCart(
  orgId: string,
  cartId: string,
  slug: string,
  quantity: number
): Promise<PublicCart> {
  const product = await findPurchasableBySlug(orgId, slug);
  if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'That product is not available on the online shop.');
  const qty = Math.min(MAX_LINE_QTY, Math.max(1, Math.floor(quantity)));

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
    const lineCount = await db.shopCartItem.count({ where: { cartId } });
    if (lineCount >= MAX_CART_LINES) {
      throw new ApiError(400, 'CART_FULL', `A cart can hold at most ${MAX_CART_LINES} different products.`);
    }
    await db.shopCartItem.create({
      data: { cartId, productId: product.product.id, quantity: qty },
    });
  }
  await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  return projectCart(cartId);
}

/** Set a line's quantity directly (slug-addressed). qty<=0 removes the line. */
export async function updateCartLine(
  orgId: string,
  cartId: string,
  slug: string,
  quantity: number
): Promise<PublicCart> {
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
  if (!productId) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That product is not in your cart.');

  const qty = Math.floor(quantity);
  if (qty <= 0) {
    await db.shopCartItem.deleteMany({ where: { cartId, productId } });
  } else {
    const updated = await db.shopCartItem.updateMany({
      where: { cartId, productId },
      data: { quantity: Math.min(MAX_LINE_QTY, qty) },
    });
    if (updated.count === 0) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That product is not in your cart.');
  }
  await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  return projectCart(cartId);
}

/** Remove one line (slug) or clear the whole cart (clear=true). */
export async function removeFromCart(cartId: string, slug: string | null, clear: boolean): Promise<PublicCart> {
  if (clear) {
    await db.shopCartItem.deleteMany({ where: { cartId } });
  } else if (slug) {
    const product = await db.product.findFirst({
      where: { ecommerceSettings: { slug } },
      select: { id: true },
    });
    if (!product) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That product is not in your cart.');
    const removed = await db.shopCartItem.deleteMany({ where: { cartId, productId: product.id } });
    if (removed.count === 0) throw new ApiError(404, 'PRODUCT_NOT_IN_CART', 'That product is not in your cart.');
  } else {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Nothing to remove.');
  }
  await db.shopCart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  return projectCart(cartId);
}
