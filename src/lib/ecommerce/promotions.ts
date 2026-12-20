// Repent Enterprise — online-shop products promotions (e-commerce Task 57).
// Developed and Powered by KINGSTECH PLC.
//
// The owner's POS promotions (Marketing → Promotions: PERCENT/FIXED value,
// scope ALL/CATEGORY/PRODUCT, minQty, live window) become a first-class
// ONLINE SHOP feature:
//   1. A "Promotions" SECTION on the storefront home — real, live,
//      storewide promotions only (nothing fabricated, nothing expired);
//   2. HONEST application at online checkout — the same best-promo-per-line
//      math POS uses (lib/pricing.bestLineDiscount), snapshotted on the
//      order exactly like line prices, zone rates and coupon discounts;
//   3. Live previews in the cart drawer/page and the checkout summary.
//
// HONESTY RULES (binding, same discipline as Task 56 flash/bundles):
//   - The online shop honors STOREWIDE promotions only (branchId NULL).
//     Branch-specific promos stay in-store-only — the shop cannot promise a
//     discount a specific branch might not fulfil.
//   - A live window only (startsAt ≤ now < endsAt when set, isActive).
//   - CATEGORY scope matches the CATEGORY SUBTREE (categoryClosure) — the
//     same semantics as POS checkout, never exact-id-only.
//   - A PRODUCT promotion whose product is not published on the shop is
//     HIDDEN from the storefront section (it is not buyable online), and a
//     CATEGORY promotion with zero published products in its subtree is
//     hidden too. No dead links, no empty category landings.
//   - FLASH SALE PRICES WIN: a line already carrying a live flash-sale price
//     is excluded from promotions (no stacking — the Task 56 rule; the
//     flash price is already the deal). Bundle lines are excluded too
//     (bundles are already deals).
//   - minQty is honored exactly like POS ("buy 2+" unlocks the discount).
import { db } from '@/lib/db';
import { categoryClosure } from '@/lib/categories';
import { bestLineDiscount, type PromotionLike } from '@/lib/pricing';

/** The engine loaded once per request: promos + per-promo category closures. */
export type StorewidePromotionEngine = {
  promos: PromotionLike[];
  /** promoId → category closure set (CATEGORY scope only). */
  categorySets: Map<string, Set<string>>;
};

/** Live storewide promotions (branchId null) + their category closures. */
export async function loadStorewidePromotionEngine(orgId: string): Promise<StorewidePromotionEngine> {
  const now = new Date();
  const promos = await db.promotion.findMany({
    where: {
      orgId,
      isActive: true,
      branchId: null, // storewide only — see the honesty rules above
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    orderBy: [{ endsAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
  });
  const categorySets = new Map<string, Set<string>>();
  const scoped = promos.filter((p) => p.scope === 'CATEGORY' && p.categoryId);
  if (scoped.length > 0) {
    const edges = await db.category.findMany({ where: { orgId }, select: { id: true, parentId: true } });
    for (const p of scoped) categorySets.set(p.id, categoryClosure(edges, [p.categoryId!]));
  }
  return { promos: promos as PromotionLike[], categorySets };
}

/** The promotions applicable to one product (ALL | CATEGORY subtree | PRODUCT). */
export function applicablePromotions(
  engine: StorewidePromotionEngine,
  product: { id: string; categoryId?: string | null }
): PromotionLike[] {
  return engine.promos.filter(
    (pr) =>
      pr.scope === 'ALL' ||
      (pr.scope === 'CATEGORY' && !!pr.categoryId && engine.categorySets.get(pr.id)?.has(product.categoryId ?? '')) ||
      (pr.scope === 'PRODUCT' && pr.productId === product.id)
  );
}

/** A promotion's discount for one line (pesewas) honoring minQty — or null. */
export function promotionLineDiscount(
  applicable: PromotionLike[],
  qty: number,
  unitPrice: number
): { promoId: string; name: string; discount: number } | null {
  return bestLineDiscount(applicable, qty, unitPrice);
}

// ---------------------------------------------------------------------------
// Storefront section + PDP badge (server-rendered, public-safe projections)
// ---------------------------------------------------------------------------

export type StorefrontPromotion = {
  id: string;
  name: string;
  description: string | null;
  type: string; // PERCENT | FIXED
  value: number; // PERCENT: basis points | FIXED: pesewas per unit
  minQty: number;
  endsAt: string | null; // ISO — the live window's end (null = no end date)
  /** Where the promo card links: a published product, a published category page, or the catalogue anchor. */
  target:
    | { kind: 'product'; slug: string; productName: string; imageUrl: string | null; unit: string | null; price: number; brand: string | null }
    | { kind: 'category'; slug: string; categoryName: string }
    | { kind: 'catalogue' };
  /** Human scope note ("Everything in the shop" / "All Stationery products" / the product name). */
  scopeNote: string;
};

/** Value text: "20%" or "GH₵1.00" (fixed promos discount PER UNIT). */
export function promotionValueText(p: { type: string; value: number }, symbol: string): string {
  if (p.type === 'PERCENT') {
    const pct = p.value / 100;
    return `${pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(1)}%`;
  }
  return `${symbol} ${(p.value / 100).toFixed(2)}`;
}

/** minQty note: "" | "when you buy 2+" etc. */
export function promotionMinQtyText(minQty: number): string {
  return minQty > 1 ? `when you buy ${minQty}+` : '';
}

/**
 * The online shop's Promotions SECTION data: live storewide promotions that
 * have something REAL to link to (published product / category with
 * published products / the catalogue). PRODUCT promos of unpublished
 * products and CATEGORY promos of empty (online) subtrees are hidden —
 * honesty: never advertise an online discount nothing online can receive.
 */
export async function listStorefrontPromotions(
  orgId: string,
  opts: { limit?: number } = {}
): Promise<StorefrontPromotion[]> {
  const limit = Math.min(12, Math.max(1, opts.limit ?? 6));
  const engine = await loadStorewidePromotionEngine(orgId);
  if (engine.promos.length === 0) return [];

  const productIds = engine.promos.filter((p) => p.scope === 'PRODUCT' && p.productId).map((p) => p.productId!);
  const categoryIds = engine.promos.filter((p) => p.scope === 'CATEGORY' && p.categoryId).map((p) => p.categoryId!);

  // Published online products for the PRODUCT-scoped promos (mini projection).
  const productRows = productIds.length
    ? await db.ecommerceProductSettings.findMany({
        where: { orgId, productId: { in: productIds }, published: true, product: { isActive: true } },
        select: {
          slug: true,
          onlinePriceOverride: true,
          product: { select: { id: true, name: true, imageUrl: true, unit: true, brand: true, retailPrice: true } },
        },
      })
    : [];
  const publishedProductById = new Map(productRows.map((r) => [r.product.id, r]));

  // Published category slugs + a per-category "has published products" check
  // (closure-aware) so every promo card lands on a REAL, non-empty page.
  const categoryRows = categoryIds.length
    ? await db.ecommerceCategorySettings.findMany({
        where: { orgId, published: true, category: { isActive: true, id: { in: categoryIds } } },
        select: { slug: true, category: { select: { id: true, name: true } } },
      })
    : [];
  const slugByCategoryId = new Map(categoryRows.map((r) => [r.category.id, r.slug]));
  const nameByCategoryId = new Map(categoryRows.map((r) => [r.category.id, r.category.name]));

  const anyPublished = await db.ecommerceProductSettings.count({ where: { orgId, published: true, product: { isActive: true } } });

  const out: StorefrontPromotion[] = [];
  for (const p of engine.promos) {
    if (out.length >= limit) break;
    if (p.scope === 'PRODUCT' && p.productId) {
      const row = publishedProductById.get(p.productId);
      if (!row) continue; // not buyable online — hidden (honesty rule)
      out.push({
        id: p.id,
        name: p.name,
        description: p.description ?? null,
        type: p.type,
        value: p.value,
        minQty: p.minQty,
        endsAt: p.endsAt ? p.endsAt.toISOString() : null,
        target: {
          kind: 'product',
          slug: row.slug,
          productName: row.product.name,
          imageUrl: row.product.imageUrl,
          unit: row.product.unit,
          price: row.onlinePriceOverride ?? row.product.retailPrice,
          brand: row.product.brand,
        },
        scopeNote: row.product.name,
      });
      continue;
    }
    if (p.scope === 'CATEGORY' && p.categoryId) {
      const closure = engine.categorySets.get(p.id);
      const inSubtree = closure
        ? await db.ecommerceProductSettings.count({
            where: { orgId, published: true, product: { isActive: true, categoryId: { in: [...closure] } } },
          })
        : 0;
      if (inSubtree === 0) continue; // empty online subtree — hidden (honesty rule)
      const slug = slugByCategoryId.get(p.categoryId);
      out.push({
        id: p.id,
        name: p.name,
        description: p.description ?? null,
        type: p.type,
        value: p.value,
        minQty: p.minQty,
        endsAt: p.endsAt ? p.endsAt.toISOString() : null,
        target: slug ? { kind: 'category', slug, categoryName: nameByCategoryId.get(p.categoryId) ?? '' } : { kind: 'catalogue' },
        scopeNote: nameByCategoryId.get(p.categoryId) ? `All ${nameByCategoryId.get(p.categoryId)} products` : 'Selected products',
      });
      continue;
    }
    // Storewide (ALL): only show when the shop has something published.
    if (anyPublished === 0) continue;
    out.push({
      id: p.id,
      name: p.name,
      description: p.description ?? null,
      type: p.type,
      value: p.value,
      minQty: p.minQty,
      endsAt: p.endsAt ? p.endsAt.toISOString() : null,
      target: { kind: 'catalogue' },
      scopeNote: 'Everything in the shop',
    });
  }
  return out;
}

/** The promotions a PDP should badge (server-computed, live storewide only). */
export async function promotionsForProduct(
  orgId: string,
  product: { id: string; categoryId?: string | null }
): Promise<{ id: string; name: string; type: string; value: number; minQty: number; endsAt: string | null }[]> {
  const engine = await loadStorewidePromotionEngine(orgId);
  return applicablePromotions(engine, product).map((p) => ({
    id: p.id,
    name: p.name,
    type: p.type,
    value: p.value,
    minQty: p.minQty,
    endsAt: p.endsAt ? p.endsAt.toISOString() : null,
  }));
}

/**
 * PDP helper: resolve a PUBLISHED product by slug, then the live storewide
 * promotions applying to it. Null when the slug is not a published product
 * (the PDP will 404 anyway). The public projection carries no internal ids,
 * so this performs the one extra (indexed) read.
 */
export async function promotionsForProductBySlug(
  orgId: string,
  slug: string
): Promise<{ id: string; name: string; type: string; value: number; minQty: number; endsAt: string | null }[] | null> {
  const row = await db.ecommerceProductSettings.findFirst({
    where: { orgId, slug, published: true, product: { isActive: true } },
    select: { product: { select: { id: true, categoryId: true } } },
  });
  if (!row) return null;
  return promotionsForProduct(orgId, row.product);
}

/** Parse the order's promotionsApplied JSON snapshot (defensive, typed). */
export function parsePromotionsApplied(raw: string | null | undefined): { name: string; line: string; discount: number }[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is { name: string; line: string; discount: number } =>
        !!p && typeof (p as any).name === 'string' && typeof (p as any).discount === 'number'
      )
      .map((p) => ({ name: p.name, line: typeof p.line === 'string' ? p.line : '', discount: Math.max(0, Math.round(p.discount)) }));
  } catch {
    return [];
  }
}
