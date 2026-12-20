// Repent Enterprise — storefront bundle service (Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// The POS Bundle/BundleComponent models (assembled-at-sale-time kits) become
// sellable on the ONLINE SHOP with additive, POS-untouched extensions:
//   - published/slug/imageUrl/onlineDescription/SEO copy/sortOrder on Bundle;
//   - ShopCartItem lines can reference a bundle (bundle:) instead of a product.
// Honesty rules (mirror the catalog's public-projection invariants):
//   - A bundle appears on the storefront ONLY when published && isActive &&
//     it has a slug && hasOwnStock is false (component-based only — exactly
//     what POS supports today).
//   - A bundle with even ONE component that left the storefront (unpublished,
//     deactivated or deleted) is HIDDEN entirely — a "3-in-1 deal" missing a
//     third cannot be sold honestly online.
//   - Availability is an honest BOOLEAN: every stock-tracked component must
//     have available inventory (stock booleans only — never counts).
//   - Pricing: the bundle's own price is the price the customer pays; the
//     compare-at is the live sum of the components' effective prices and is
//     shown ONLY when it is genuinely higher (never an invented saving).
// Cart slug namespace: bundle lines are addressed as `bundle:{slug}` so the
// one public cart API keeps its single `slug` field for both kinds.
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { slugify, isValidSlug } from './catalog';

/** Cart slug namespace for bundle lines (distinct from product slugs). */
export const BUNDLE_CART_PREFIX = 'bundle:';

export function isBundleCartSlug(slug: string): boolean {
  return slug.startsWith(BUNDLE_CART_PREFIX);
}
export function bundleCartSlug(slug: string): string {
  return `${BUNDLE_CART_PREFIX}${slug}`;
}
export function bundleSlugFromCartSlug(slug: string): string {
  return slug.slice(BUNDLE_CART_PREFIX.length);
}

export type PublicBundleComponent = {
  productId: string;
  slug: string | null; // the component's own PDP slug (linked from the bundle page)
  name: string;
  imageUrl: string | null;
  unit: string;
  qty: number;
  price: number; // the component's effective regular price (pesewas) — honest, never cost
};

export type PublicBundle = {
  slug: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  price: number; // pesewas — the bundle price the customer pays
  comparePrice: number | null; // components sum — ONLY when it is a genuine saving
  savings: number; // pesewas
  savingsPercent: number | null;
  inStock: boolean;
  componentCount: number;
  items: PublicBundleComponent[];
  seoTitle: string | null;
  seoDescription: string | null;
};

/** Everything the storefront needs to evaluate a bundle row's components. */
const COMPONENT_SELECT = {
  qty: true,
  product: {
    select: {
      id: true,
      name: true,
      unit: true,
      imageUrl: true,
      retailPrice: true,
      trackStock: true,
      isActive: true,
      ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
    },
  },
} as const;

type ComponentRow = {
  qty: number;
  product: {
    id: string;
    name: string;
    unit: string;
    imageUrl: string | null;
    retailPrice: number;
    trackStock: boolean;
    isActive: boolean;
    ecommerceSettings: { published: boolean; slug: string | null; onlinePriceOverride: number | null } | null;
  };
};

/** A bundle row with its components (the shape every storefront read uses). */
type BundleRow = {
  id: string;
  name: string;
  price: number;
  description: string | null;
  imageUrl: string | null;
  published: boolean;
  isActive: boolean;
  slug: string | null;
  hasOwnStock: boolean;
  onlineDescription: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  components: ComponentRow[];
};

/** In-stock BOOLEAN per product id (available = quantity - reserved > 0). */
export async function bundleStockFlags(productIds: string[]): Promise<Map<string, boolean>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const sums = await db.inventoryBalance.groupBy({
    by: ['productId'],
    where: { productId: { in: ids } },
    _sum: { quantity: true, reserved: true },
  });
  return new Map(sums.map((s) => [s.productId, (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0]));
}

/**
 * Cart + placement helper: evaluate a bundle row for SALE on the storefront.
 * Returns the purchasable essentials, or null when the bundle must not be
 * sold right now (unpublished/inactive/slugless/own-stock/a component gone).
 * inStock is the honest AND across stock-tracked components. The component
 * shape is the MINIMUM the evaluation reads — cart/order selects may carry
 * richer rows (structural typing passes them straight through).
 */
export function evaluateBundleLine(
  bundle: {
    name: string;
    price: number;
    imageUrl: string | null;
    published: boolean;
    isActive: boolean;
    slug: string | null;
    hasOwnStock: boolean;
    components: {
      qty: number;
      product: {
        id: string;
        isActive: boolean;
        trackStock: boolean;
        ecommerceSettings: { published: boolean; slug: string | null; onlinePriceOverride: number | null } | null;
      };
    }[];
  },
  stock: Map<string, boolean>
): { slug: string; unitPrice: number; imageUrl: string | null; inStock: boolean } | null {
  if (!bundle.published || !bundle.isActive || !bundle.slug || bundle.hasOwnStock) return null;
  let inStock = true;
  for (const c of bundle.components) {
    const s = c.product.ecommerceSettings;
    if (!c.product.isActive || s?.published !== true || !s.slug) return null; // a component left the shop → no honest sale
    if (c.product.trackStock && !(stock.get(c.product.id) ?? false)) inStock = false;
  }
  return {
    slug: bundle.slug,
    unitPrice: bundle.price,
    imageUrl: bundle.imageUrl,
    inStock,
  };
}

/** Project a bundle row for the PUBLIC storefront (or null — no oracle). */
function projectPublicBundle(bundle: BundleRow, stock: Map<string, boolean>): PublicBundle | null {
  const ev = evaluateBundleLine(bundle, stock);
  if (!ev || bundle.components.length === 0) return null;
  const items: PublicBundleComponent[] = [...bundle.components]
    .sort((a, b) => a.product.name.localeCompare(b.product.name))
    .map((c) => ({
      productId: c.product.id,
      slug: c.product.ecommerceSettings?.slug ?? null,
      name: c.product.name,
      imageUrl: c.product.imageUrl,
      unit: c.product.unit,
      qty: c.qty,
      price: c.product.ecommerceSettings?.onlinePriceOverride ?? c.product.retailPrice,
    }));
  const compare = items.reduce((n, i) => n + i.price * i.qty, 0);
  const savings = compare - bundle.price;
  return {
    slug: bundle.slug!,
    name: bundle.name,
    description: bundle.onlineDescription ?? bundle.description,
    imageUrl: bundle.imageUrl ?? items.find((i) => i.imageUrl)?.imageUrl ?? null,
    price: bundle.price,
    comparePrice: savings > 0 ? compare : null,
    savings: savings > 0 ? savings : 0,
    savingsPercent: savings > 0 ? Math.round((savings / compare) * 100) : null,
    inStock: ev.inStock,
    componentCount: items.length,
    items,
    seoTitle: bundle.seoTitle,
    seoDescription: bundle.seoDescription,
  };
}

/** Published bundles for the shop home rail (savings first, admin sort kept). */
export async function listPublicBundles(orgId: string, opts: { limit?: number } = {}) {
  const take = Math.min(12, Math.max(1, opts.limit ?? 8));
  const rows = (await db.bundle.findMany({
    where: { orgId, isActive: true, published: true, slug: { not: null }, hasOwnStock: false },
    orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }],
    take: take * 2,
    select: {
      id: true,
      name: true,
      price: true,
      description: true,
      imageUrl: true,
      published: true,
      isActive: true,
      slug: true,
      hasOwnStock: true,
      onlineDescription: true,
      seoTitle: true,
      seoDescription: true,
      components: { select: COMPONENT_SELECT },
    },
  })) as unknown as BundleRow[];
  const stock = await bundleStockFlags(rows.flatMap((b) => b.components.map((c) => c.product.id)));
  const projected = rows
    .map((b) => projectPublicBundle(b, stock))
    .filter((b): b is PublicBundle => b !== null)
    .sort((a, b) => (b.savingsPercent ?? 0) - (a.savingsPercent ?? 0));
  return projected.slice(0, take);
}

/** One published bundle by slug — 404-shaped (null) for anything else. */
export async function getPublicBundleBySlug(orgId: string, slug: string) {
  const row = (await db.bundle.findFirst({
    where: { orgId, slug, isActive: true, published: true, hasOwnStock: false },
    select: {
      id: true,
      name: true,
      price: true,
      description: true,
      imageUrl: true,
      published: true,
      isActive: true,
      slug: true,
      hasOwnStock: true,
      onlineDescription: true,
      seoTitle: true,
      seoDescription: true,
      components: { select: COMPONENT_SELECT },
    },
  })) as unknown as BundleRow | null;
  if (!row) return null;
  const stock = await bundleStockFlags(row.components.map((c) => c.product.id));
  return projectPublicBundle(row, stock);
}

/** Unique slug for a bundle (bundle-table clash-check only — /b/{slug} is its
 *  own URL namespace, separate from products' /p/{slug}). */
export async function suggestBundleSlug(orgId: string, base: string, bundleId?: string): Promise<string> {
  let candidate = slugify(base);
  if (!isValidSlug(candidate)) candidate = `b-${Date.now().toString(36)}`;
  let final = candidate;
  for (let i = 2; i < 100; i++) {
    const clash = await db.bundle.findFirst({
      where: { orgId, slug: final, ...(bundleId ? { id: { not: bundleId } } : {}) },
      select: { id: true },
    });
    if (!clash) return final;
    final = `${candidate}-${i}`;
  }
  return `${candidate}-${Date.now().toString(36)}`;
}

// ---------------------------------------------------------------------------
// Admin reads + writes (route layer enforces ecommerce.catalog.* permissions)
// ---------------------------------------------------------------------------

export type AdminShopBundle = {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  description: string | null;
  onlineDescription: string | null;
  imageUrl: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  sortOrder: number;
  published: boolean;
  slug: string | null;
  suggestedSlug: string;
  isActive: boolean;
  hasOwnStock: boolean;
  componentCount: number;
  componentSum: number; // live sum of component effective prices (the honest compare-at)
  components: { productId: string; productName: string; qty: number; price: number; imageUrl: string | null; published: boolean }[];
};

export async function listAdminShopBundles(orgId: string): Promise<AdminShopBundle[]> {
  const rows = (await db.bundle.findMany({
    where: { orgId },
    orderBy: [{ name: 'asc' }],
    select: {
      id: true,
      name: true,
      sku: true,
      price: true,
      description: true,
      imageUrl: true,
      published: true,
      isActive: true,
      slug: true,
      hasOwnStock: true,
      onlineDescription: true,
      seoTitle: true,
      seoDescription: true,
      sortOrder: true,
      components: { select: COMPONENT_SELECT },
    },
  })) as unknown as (BundleRow & { sku: string | null; sortOrder: number })[];
  return rows.map((b) => {
    const components = [...b.components]
      .sort((a, c) => a.product.name.localeCompare(c.product.name))
      .map((c) => ({
        productId: c.product.id,
        productName: c.product.name,
        qty: c.qty,
        price: c.product.ecommerceSettings?.onlinePriceOverride ?? c.product.retailPrice,
        imageUrl: c.product.imageUrl,
        published: c.product.ecommerceSettings?.published === true && c.product.isActive,
      }));
    return {
      id: b.id,
      name: b.name,
      sku: b.sku,
      price: b.price,
      description: b.description,
      onlineDescription: b.onlineDescription,
      imageUrl: b.imageUrl,
      seoTitle: b.seoTitle,
      seoDescription: b.seoDescription,
      sortOrder: b.sortOrder,
      published: b.published,
      slug: b.slug,
      suggestedSlug: b.slug ?? slugify(b.name),
      isActive: b.isActive,
      hasOwnStock: b.hasOwnStock,
      componentCount: components.length,
      componentSum: components.reduce((n, c) => n + c.price * c.qty, 0),
      components,
    };
  });
}

export interface ShopBundlePatch {
  name: string;
  price: number;
  description?: string | null;
  onlineDescription?: string | null;
  imageUrl?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  sortOrder?: number;
  published?: boolean;
  slug?: string | null;
  components?: { productId: string; qty: number }[];
}

/** Create or update a bundle's storefront record. Validates like the POS
 *  bundle API (name/price/components), mints the slug on first publish,
 *  replaces components wholesale inside a transaction, and refuses to
 *  publish own-stock bundles (component-based only). Returns the stored row. */
export async function upsertShopBundle(orgId: string, bundleId: string | null, patch: ShopBundlePatch) {
  const name = patch.name.trim();
  if (name.length < 2 || name.length > 120) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Bundle names must be 2–120 characters.');
  }
  if (!Number.isInteger(patch.price) || patch.price < 1 || patch.price > 1_000_000_000) {
    throw new ApiError(400, 'INVALID_PRICE', 'The bundle price must be a positive amount in pesewas (integer).');
  }
  const components = patch.components;
  if (!components || components.length === 0 || components.length > 50) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A bundle needs 1–50 component products.');
  }
  const seen = new Set<string>();
  for (const c of components) {
    if (!Number.isInteger(c.qty) || c.qty < 1 || c.qty > 1000) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Component quantities must be 1–1000.');
    }
    if (seen.has(c.productId)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Each product may appear once in a bundle — adjust its quantity instead.');
    }
    seen.add(c.productId);
  }
  const products = await db.product.findMany({
    where: { orgId, id: { in: components.map((c) => c.productId) } },
    select: { id: true, isActive: true },
  });
  if (products.length !== seen.size) {
    throw new ApiError(400, 'PRODUCT_INVALID', 'One or more component products do not exist in this organisation.');
  }
  if (products.some((p) => !p.isActive)) {
    throw new ApiError(400, 'PRODUCT_INACTIVE', 'Deactivated products cannot be part of a shop bundle.');
  }

  let slug: string | null;
  if (patch.slug !== undefined && patch.slug !== null && patch.slug.trim() !== '') {
    const wanted = patch.slug.trim().toLowerCase();
    if (!isValidSlug(wanted)) {
      throw new ApiError(400, 'INVALID_SLUG', 'Slugs must be 2–120 chars: lowercase letters, digits and single hyphens (no leading/trailing hyphen).');
    }
    const clash = await db.bundle.findFirst({ where: { orgId, slug: wanted, ...(bundleId ? { id: { not: bundleId } } : {}) }, select: { id: true } });
    if (clash) throw new ApiError(409, 'SLUG_TAKEN', 'That slug is already used by another bundle.');
    slug = wanted;
  } else if (bundleId) {
    slug = (await db.bundle.findUnique({ where: { id: bundleId }, select: { slug: true } }))?.slug ?? null;
  } else {
    slug = null;
  }

  const wantPublished = patch.published ?? false;
  if (wantPublished) {
    const existing = bundleId ? await db.bundle.findUnique({ where: { id: bundleId }, select: { hasOwnStock: true, slug: true } }) : null;
    if (existing?.hasOwnStock) {
      throw new ApiError(400, 'NOT_SUPPORTED', 'Bundles with their own stock cannot be published to the online shop (component-based bundles only).');
    }
    if (!slug) slug = await suggestBundleSlug(orgId, name, bundleId ?? undefined);
  }

  const data = {
    name,
    price: patch.price,
    ...(patch.description !== undefined ? { description: patch.description || null } : {}),
    onlineDescription: patch.onlineDescription || null,
    imageUrl: patch.imageUrl || null,
    seoTitle: patch.seoTitle || null,
    seoDescription: patch.seoDescription || null,
    sortOrder: patch.sortOrder ?? 0,
    ...(slug ? { slug } : {}),
    ...(patch.published !== undefined ? { published: patch.published } : {}),
  };

  return db.$transaction(async (tx) => {
    let bundle;
    if (bundleId) {
      const existing = await tx.bundle.findFirst({ where: { id: bundleId, orgId }, select: { id: true } });
      if (!existing) throw new ApiError(404, 'BUNDLE_NOT_FOUND', 'That bundle was not found.');
      bundle = await tx.bundle.update({ where: { id: bundleId }, data });
    } else {
      bundle = await tx.bundle.create({
        data: {
          orgId,
          hasOwnStock: false,
          isActive: true,
          ...data,
        },
      });
    }
    if (components) {
      await tx.bundleComponent.deleteMany({ where: { bundleId: bundle.id } });
      await tx.bundleComponent.createMany({
        data: components.map((c) => ({ bundleId: bundle.id, productId: c.productId, qty: c.qty })),
      });
    }
    return { id: bundle.id, name: bundle.name, slug: bundle.slug, published: bundle.published };
  });
}
