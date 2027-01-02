// Repent Enterprise — e-commerce catalog service (Stage 1 foundation).
// Developed and Powered by KINGSTECH PLC.
//
// Single source of truth for the online-shop catalog, shared by:
//   - the PUBLIC read API (src/app/api/public/shop/*) — rate-limited, no auth;
//   - the shop pages (src/app/shop/*) — server-rendered directly from here;
//   - the ADMIN publish API (src/app/api/ecommerce/catalog/*) — permission-gated.
//
// Security invariants (Stage 0 audit §17.2 — never violate):
//   - PUBLIC projections expose ONLY storefront-safe fields: name, slug, brand,
//     unit, effective price, descriptions, image URL, availability BOOLEAN.
//     NEVER costPrice, supplier data, staff data, reorder levels or precise
//     stock quantities (availability display only).
//   - A product appears in the public catalog ONLY when its own
//     EcommerceProductSettings.published is true AND the product is active.
//   - Effective price is ALWAYS server-computed:
//     onlinePriceOverride ?? product.retailPrice (integer pesewas).
//   - Category publish flags control NAVIGATION visibility only; product
//     visibility is decided by the product's own flag. Browsing a published
//     category shows its published products across its subtree.

// Public projections additionally carry the product's online GALLERY
// (imageUrls: cover first, then attached ImageAsset rows by sortOrder) and the
// admin-authored SEO copy (seoTitle/seoDescription — storefront-safe marketing
// text only). STILL never: costs, suppliers, reorder levels or stock counts.
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { canonicalHost } from '@/lib/public-hosts';

export const SHOP_SETTING_KEY = 'ecommerce';

/** The configured public shop domain (env SHOP_HOST, e.g.
 *  shop.repententerprise.com) without scheme — or null when no domain is
 *  connected yet. Task 87: SHOP_HOST accepts a comma-separated list
 *  (www-variants included); THIS returns the CANONICAL host (the first
 *  entry) — the one every absolute URL (canonical, OG, sitemap, robots)
 *  is built from; the middleware matches the full list via
 *  hostMatchesConfigured. SEO stays deliberately OFF until a host exists
 *  AND the shop master switch is on: no honest page can advertise a
 *  canonical URL that no customer can visit. */
export function shopHost(): string | null {
  return canonicalHost(process.env.SHOP_HOST);
}

/** True when the shop is BOTH enabled and reachable on a real domain — the
 *  only state in which search indexing is honest. */
export async function shopIsIndexable(orgId: string): Promise<boolean> {
  const host = shopHost();
  if (!host) return false;
  const config = await getShopConfig(orgId);
  return config.enabled;
}

/** Base for absolute public URLs when SEO is on (https://host), else null. */
export function shopSeoBase(): string | null {
  const host = shopHost();
  return host ? `https://${host}` : null;
}

// ---------------------------------------------------------------------------
// Shop configuration (Setting key 'ecommerce', JSON — mirrors 'notifications')
// ---------------------------------------------------------------------------

export interface ShopConfig {
  /** master switch: when false the public shop renders its "coming soon" state */
  enabled: boolean;
  /** Stage 7 — reviews master switch: the PDP review section + submit form
   *  render ONLY when this is on. OFF by default (the roadmap's "reviews if
   *  enabled"); the admin flips it in Online Shop → Reviews. */
  reviewsEnabled: boolean;
  /** Task 61 — WhatsApp support master switch: the floating click-to-chat
   *  button renders on every storefront page only when this is on AND at
   *  least one active support contact exists. Admin-managed in Online Shop
   *  → Support. */
  supportWhatsapp: boolean;
  /** Task 61 — the prefilled message a customer lands in WhatsApp with
   *  (blank = the sensible default greeting). Admin-managed, org-scoped. */
  supportWhatsappMessage: string;
}

const DEFAULT_SHOP_CONFIG: ShopConfig = { enabled: false, reviewsEnabled: false, supportWhatsapp: false, supportWhatsappMessage: '' };

/** Task 61 — the honest default greeting when the admin leaves the prefilled
 *  message blank: the customer opens the chat with a useful first line. */
export const DEFAULT_WHATSAPP_MESSAGE = 'Hello! I need some help with the online shop.';

export async function getShopConfig(orgId: string): Promise<ShopConfig> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
  if (!row) return { ...DEFAULT_SHOP_CONFIG };
  try {
    const v = JSON.parse(row.value);
    return {
      enabled: typeof v?.enabled === 'boolean' ? v.enabled : false,
      reviewsEnabled: typeof v?.reviewsEnabled === 'boolean' ? v.reviewsEnabled : false,
      supportWhatsapp: typeof v?.supportWhatsapp === 'boolean' ? v.supportWhatsapp : false,
      supportWhatsappMessage: typeof v?.supportWhatsappMessage === 'string' ? v.supportWhatsappMessage : '',
    };
  } catch {
    return { ...DEFAULT_SHOP_CONFIG };
  }
}

/**
 * Public org resolution. The system is single-organisation by design; public
 * endpoints have no session, so the org is the first (only) one. Selects only
 * storefront-safe public branding fields.
 */
export async function resolvePublicOrg() {
  return db.organization.findFirst({
    select: { id: true, name: true, phone: true, address: true, email: true, currency: true, currencySymbol: true },
    orderBy: { createdAt: 'asc' },
  });
}

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics left by NFKD
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '');
}

export function isValidSlug(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 120 && SLUG_RE.test(slug);
}

/** Unique slug for a product: base (or existing) + numeric suffix if taken. */
export async function suggestProductSlug(orgId: string, base: string, productId?: string): Promise<string> {
  let candidate = slugify(base);
  if (!isValidSlug(candidate)) candidate = `p-${Date.now().toString(36)}`;
  let final = candidate;
  for (let i = 2; i < 100; i++) {
    const clash = await db.ecommerceProductSettings.findFirst({
      where: { slug: final, ...(productId ? { productId: { not: productId } } : {}) },
      select: { id: true },
    });
    if (!clash) return final;
    final = `${candidate}-${i}`;
  }
  final = `${candidate}-${Date.now().toString(36)}`;
  return final;
}

/** Unique slug for a category: base (or existing) + numeric suffix if taken. */
export async function suggestCategorySlug(base: string, categoryId?: string): Promise<string> {
  let candidate = slugify(base);
  if (!isValidSlug(candidate)) candidate = `c-${Date.now().toString(36)}`;
  let final = candidate;
  for (let i = 2; i < 100; i++) {
    const clash = await db.ecommerceCategorySettings.findFirst({
      where: { slug: final, ...(categoryId ? { categoryId: { not: categoryId } } : {}) },
      select: { id: true },
    });
    if (!clash) return final;
    final = `${candidate}-${i}`;
  }
  return `${candidate}-${Date.now().toString(36)}`;
}

// ---------------------------------------------------------------------------
// Public catalog reads
// ---------------------------------------------------------------------------

export type PublicProductSort = 'featured' | 'name' | 'price-asc' | 'price-desc';

export interface ListPublicProductsOptions {
  q?: string;
  categoryId?: string;
  featured?: boolean;
  sort?: PublicProductSort;
  /** Task 54 — explicit slug batch (recently-viewed rail): fetches ONLY these
   * slugs (published/active), returning them in the CALLER's order. */
  slugs?: string[];
  page: number;
  pageSize: number;
}

const PUBLIC_PRODUCT_SELECT = {
  slug: true,
  published: true,
  featured: true,
  sortOrder: true,
  onlinePriceOverride: true,
  onlineDescription: true,
  seoTitle: true,
  seoDescription: true,
  product: {
    select: {
      id: true,
      name: true,
      brand: true,
      unit: true,
      retailPrice: true,
      description: true,
      imageUrl: true,
      trackStock: true,
      isActive: true,
      category: { select: { id: true, name: true } },
    },
  },
} as const;

type SettingsRow = {
  slug: string;
  published: boolean;
  featured: boolean;
  sortOrder: number;
  onlinePriceOverride: number | null;
  onlineDescription: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  product: {
    id: string;
    name: string;
    brand: string | null;
    unit: string;
    retailPrice: number;
    description: string | null;
    imageUrl: string | null;
    trackStock: boolean;
    isActive: boolean;
    category: { id: string; name: string } | null;
  };
};

function effectivePrice(row: SettingsRow): number {
  return row.onlinePriceOverride ?? row.product.retailPrice;
}

// ---------------------------------------------------------------------------
// Task 56 — FLASH SALES. A live sale window (startsAt <= now < endsAt AND
// isActive) may carry a per-product sale price. Resolution rules are
// deliberately boring and honest:
//   - the sale only prices when it BEATS the regular effective price
//     (onlinePriceOverride ?? retailPrice) — never an invented "discount";
//   - several live sales on one product → the LOWEST salePrice wins
//     (deterministic, customer-favouring); that winning sale also provides
//     the countdown end time + name;
//   - anything outside its window simply does not price: the storefront
//     silently falls back to the regular price (no stale badges, no lies).
// ---------------------------------------------------------------------------

export type FlashPricing = {
  salePrice: number; // pesewas
  endsAt: string; // ISO string — the winning sale's window end
  saleName: string;
};

/** Batch-resolve the live flash pricing for a set of product ids. */
export async function flashPriceMap(orgId: string, productIds: string[]): Promise<Map<string, FlashPricing>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const now = new Date();
  let sales: { name: string; endsAt: Date; items: { productId: string; salePrice: number }[] }[];
  try {
    sales = await db.flashSale.findMany({
      where: {
        orgId,
        isActive: true,
        startsAt: { lte: now },
        endsAt: { gt: now },
        items: { some: { productId: { in: ids } } },
      },
      select: {
        name: true,
        endsAt: true,
        items: { where: { productId: { in: ids } }, select: { productId: true, salePrice: true } },
      },
    });
  } catch {
    return new Map(); // a broken sale read must never break the catalogue
  }
  const map = new Map<string, FlashPricing>();
  for (const sale of sales) {
    for (const item of sale.items) {
      const cur = map.get(item.productId);
      if (!cur || item.salePrice < cur.salePrice) {
        map.set(item.productId, { salePrice: item.salePrice, endsAt: sale.endsAt.toISOString(), saleName: sale.name });
      }
    }
  }
  return map;
}

/** Task 54 — APPROVED-review rating aggregates per product. Gated by the
 * reviews master switch: while reviews are OFF nothing leaks (owner's lever,
 * same as the PDP section). average is null when a product has no approved
 * reviews; the map simply omits those. */
async function ratingMapFor(productIds: string[], reviewsEnabled: boolean): Promise<Map<string, { average: number; count: number }>> {
  if (!reviewsEnabled || productIds.length === 0) return new Map();
  try {
    const groups = await db.productReview.groupBy({
      by: ['productId'],
      where: { productId: { in: productIds }, status: 'APPROVED' },
      _avg: { rating: true },
      _count: { _all: true },
    });
    return new Map(
      groups
        .filter((g) => (g._count._all ?? 0) > 0 && g._avg.rating !== null)
        .map((g) => [g.productId, { average: Math.round((g._avg.rating ?? 0) * 10) / 10, count: g._count._all }])
    );
  } catch {
    return new Map(); // a broken aggregate never takes the page down
  }
}

export async function listPublicProducts(orgId: string, opts: ListPublicProductsOptions) {
  // Task 54 — SLUGS MODE: an explicit, order-preserving batch (the
  // recently-viewed rail). Everything else about the projection is the same
  // honest one: published + active only, boolean availability, ratings
  // gated by the reviews switch.
  if (opts.slugs) {
    const wanted = [...new Set(opts.slugs.filter((s) => typeof s === 'string' && s.length <= 120))].slice(0, 20);
    if (wanted.length === 0) return { items: [], total: 0, page: 1, pageSize: wanted.length };
    const rows = await db.ecommerceProductSettings.findMany({
      where: { orgId, slug: { in: wanted }, published: true, product: { isActive: true } },
      select: PUBLIC_PRODUCT_SELECT,
    });
    const config = await getShopConfig(orgId);
    const assembled = await assemblePublicProducts(orgId, rows, config.reviewsEnabled);
    const bySlug = new Map(assembled.map((p) => [p.slug, p]));
    const items = wanted.map((s) => bySlug.get(s)).filter((p): p is NonNullable<typeof p> => p !== undefined);
    return { items, total: items.length, page: 1, pageSize: wanted.length };
  }

  const take = Math.min(60, Math.max(1, opts.pageSize));
  const page = Math.max(1, opts.page);
  const skip = (page - 1) * take;

  // Category browse = the requested category's subtree (two-level tree).
  let categoryIds: string[] | undefined;
  if (opts.categoryId) {
    const cat = await db.category.findFirst({ where: { id: opts.categoryId, orgId }, select: { id: true, isActive: true } });
    if (!cat || !cat.isActive) return { items: [], total: 0, page, pageSize: take };
    const children = await db.category.findMany({ where: { orgId, parentId: opts.categoryId }, select: { id: true } });
    categoryIds = [opts.categoryId, ...children.map((c) => c.id)];
  }

  const q = opts.q?.trim();
  const where = {
    orgId,
    published: true,
    ...(opts.featured === true ? { featured: true } : {}),
    product: {
      isActive: true,
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' as const } },
              { brand: { contains: q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    },
  };

  const [rows, total] = await Promise.all([
    db.ecommerceProductSettings.findMany({
      where,
      orderBy: [{ featured: 'desc' as const }, { sortOrder: 'asc' as const }, { product: { name: 'asc' as const } }],
      take,
      skip,
      select: PUBLIC_PRODUCT_SELECT,
    }),
    db.ecommerceProductSettings.count({ where }),
  ]);

  const config = await getShopConfig(orgId);
  const items = await assemblePublicProducts(orgId, rows, config.reviewsEnabled);
  if (opts.sort === 'price-asc') items.sort((a, b) => a.price - b.price);
  else if (opts.sort === 'price-desc') items.sort((a, b) => b.price - a.price);
  else if (opts.sort === 'name') items.sort((a, b) => a.name.localeCompare(b.name));

  return { items, total, page, pageSize: take };
}

/** Shared post-fetch assembly for every public-products read: honest boolean
 * availability, galleries, and (Task 54) rating aggregates gated by the
 * reviews master switch. */
async function assemblePublicProducts(
  orgId: string,
  rows: SettingsRow[],
  reviewsEnabled: boolean
) {
  const ids = rows.map((r) => r.product.id);
  const sums = ids.length
    ? await db.inventoryBalance.groupBy({ by: ['productId'], where: { productId: { in: ids } }, _sum: { quantity: true, reserved: true } })
    : [];
  const stock = new Map(sums.map((s) => [s.productId, (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0]));
  const galleries = await galleryMaps(ids);
  const ratings = await ratingMapFor(ids, reviewsEnabled);
  const flash = await flashPriceMap(orgId, ids);

  return rows
    .filter((r) => r.product.isActive)
    .map((r) => {
      const inStock = r.product.trackStock ? (stock.get(r.product.id) ?? false) : true;
      return toPublicProduct(r, inStock, galleries.get(r.product.id), ratings.get(r.product.id) ?? null, flash.get(r.product.id) ?? null);
    });
}

/** Batch online-gallery URLs for products (cover NOT included — the caller
 *  adds product.imageUrl first; dedup keeps the cover unique in the list). */
async function galleryMaps(productIds: string[]): Promise<Map<string, string[]>> {
  if (productIds.length === 0) return new Map();
  const rows = await db.imageAsset.findMany({
    where: { productId: { in: productIds } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { productId: true, url: true },
  });
  const map = new Map<string, string[]>();
  for (const r of rows) {
    // productId is nullable on the model but guaranteed here by the where-clause.
    if (!r.productId) continue;
    const list = map.get(r.productId) ?? [];
    if (!list.includes(r.url)) list.push(r.url);
    map.set(r.productId, list);
  }
  return map;
}

/** Public image list: cover first, then gallery, deduped. */
function imageUrlsFor(cover: string | null, gallery: string[] | undefined): string[] {
  const urls: string[] = [];
  if (cover) urls.push(cover);
  for (const u of gallery ?? []) if (!urls.includes(u)) urls.push(u);
  return urls;
}

function toPublicProduct(
  row: SettingsRow,
  inStock: boolean,
  gallery?: string[],
  rating: { average: number; count: number } | null = null,
  flash?: FlashPricing | null
) {
  const regular = effectivePrice(row);
  const sale = flash && flash.salePrice < regular ? flash : null;
  return {
    slug: row.slug,
    name: row.product.name,
    brand: row.product.brand,
    unit: row.product.unit,
    price: sale ? sale.salePrice : regular, // integer pesewas, server-computed (Task 56: flash price when a live sale beats it)
    comparePrice: sale ? regular : null, // Task 56 — the struck-through regular price (only when genuinely discounted)
    flashEndsAt: sale ? sale.endsAt : null, // Task 56 — countdown target for the winning sale window
    flashSaleName: sale ? sale.saleName : null,
    description: row.onlineDescription ?? row.product.description,
    imageUrl: row.product.imageUrl,
    imageUrls: imageUrlsFor(row.product.imageUrl, gallery),
    featured: row.featured,
    categoryName: row.product.category?.name ?? null,
    categoryId: row.product.category?.id ?? null,
    inStock,
    rating: rating ? { average: rating.average, count: rating.count } : { average: null, count: 0 }, // Task 54 — APPROVED-review aggregate, reviews-switch gated
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
  };
}

export async function getPublicProductBySlug(orgId: string, slug: string) {
  const row = await db.ecommerceProductSettings.findFirst({
    where: { orgId, slug, published: true, product: { isActive: true } },
    select: PUBLIC_PRODUCT_SELECT,
  });
  if (!row) return null;
  const sums = await db.inventoryBalance.groupBy({
    by: ['productId'],
    where: { productId: row.product.id },
    _sum: { quantity: true, reserved: true },
  });
  const s = sums[0];
  const inStock = row.product.trackStock ? (s ? (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0 : false) : true;
  const galleries = await galleryMaps([row.product.id]);
  const config = await getShopConfig(orgId);
  const ratings = await ratingMapFor([row.product.id], config.reviewsEnabled);
  const flash = await flashPriceMap(orgId, [row.product.id]);
  return toPublicProduct(row, inStock, galleries.get(row.product.id), ratings.get(row.product.id) ?? null, flash.get(row.product.id) ?? null);
}

export async function listPublicCategories(orgId: string) {
  const rows = await db.ecommerceCategorySettings.findMany({
    where: { orgId, published: true, category: { isActive: true } },
    orderBy: [{ sortOrder: 'asc' }, { category: { name: 'asc' } }],
    select: {
      sortOrder: true,
      slug: true,
      category: { select: { id: true, name: true, parentId: true, isActive: true } },
    },
  });
  return rows.map((r) => ({ id: r.category.id, name: r.category.name, slug: r.slug, parentId: r.category.parentId, sortOrder: r.sortOrder }));
}

/** Task 54 — TOP PICKS: the shop's real best sellers, ranked by units
 * actually ordered on non-cancelled online orders (the same honest
 * definition the analytics Overview uses). Resolves the sold products back
 * through the PUBLIC projection (still-published + active only), preserves
 * the sales rank, and hides itself when fewer than `min` sellers exist. */
export async function listTopPickedProducts(
  orgId: string,
  opts: { limit: number; excludeSlug?: string; min?: number }
) {
  const limit = Math.min(12, Math.max(1, opts.limit));
  const min = Math.max(1, opts.min ?? limit);
  const groups = await db.shopOrderItem.groupBy({
    by: ['productId'],
    where: { order: { orgId, status: { not: 'CANCELLED' } }, productId: { not: null } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: 'desc' } },
    take: limit * 3, // headroom: sold products may since be unpublished/deleted
  });
  const soldIds = groups.map((g) => g.productId).filter((id): id is string => id !== null);
  if (soldIds.length === 0) return { items: [], totalSold: 0 };
  const publishedRows = await db.ecommerceProductSettings.findMany({
    where: { orgId, productId: { in: soldIds }, published: true, product: { isActive: true } },
    select: { slug: true, productId: true },
  });
  const slugByProduct = new Map(publishedRows.map((r) => [r.productId, r.slug]));
  const rankedSlugs: string[] = [];
  for (const g of groups) {
    const slug = g.productId ? slugByProduct.get(g.productId) : undefined;
    if (slug && slug !== opts.excludeSlug && !rankedSlugs.includes(slug)) {
      rankedSlugs.push(slug);
      if (rankedSlugs.length >= limit) break;
    }
  }
  if (rankedSlugs.length < min) return { items: [], totalSold: soldIds.length };
  const { items } = await listPublicProducts(orgId, { slugs: rankedSlugs, page: 1, pageSize: rankedSlugs.length });
  return { items, totalSold: soldIds.length };
}

/** Task 56 — FLASH STRIP for the shop home: the soonest-ending LIVE sale
 *  with at least one still-published, genuinely-discounted product. Every
 *  item goes through the SAME honest projection (sale price + compare-at +
 *  the winning window's end), sorted deepest discount first. Returns null
 *  whenever there is nothing honest to show (no live sale / all items
 *  unpublished or priced at/above regular). A broken read must hide the
 *  section, never break the page — the caller wraps in try/catch. */
export async function listFlashSaleProducts(orgId: string, opts: { limit: number }) {
  const limit = Math.min(12, Math.max(1, opts.limit));
  const now = new Date();
  const sale = await db.flashSale.findFirst({
    where: { orgId, isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: { endsAt: 'asc' },
    select: { id: true, name: true, endsAt: true, items: { select: { productId: true } } },
  });
  if (!sale || sale.items.length === 0) return null;

  const rows = await db.ecommerceProductSettings.findMany({
    where: {
      orgId,
      published: true,
      product: { isActive: true, id: { in: sale.items.map((i) => i.productId) } },
    },
    select: PUBLIC_PRODUCT_SELECT,
  });
  const config = await getShopConfig(orgId);
  const items = await assemblePublicProducts(orgId, rows, config.reviewsEnabled);
  const live = items.filter((p) => p.comparePrice !== null && p.comparePrice > p.price);
  if (live.length === 0) return null;
  live.sort((a, b) => b.comparePrice! - b.price - (a.comparePrice! - a.price));
  return {
    sale: { name: sale.name, endsAt: sale.endsAt.toISOString() },
    items: live.slice(0, limit),
  };
}

/** Public category by slug — 404-shaped (null) for anything unpublished,
 *  unknown or slug-less. No existence oracle for hidden categories. */
export async function getPublicCategoryBySlug(orgId: string, slug: string) {
  const row = await db.ecommerceCategorySettings.findFirst({
    where: { orgId, slug, published: true, category: { isActive: true } },
    orderBy: { createdAt: 'asc' },
    select: {
      sortOrder: true,
      slug: true,
      category: { select: { id: true, name: true, parentId: true } },
    },
  });
  if (!row) return null;
  return { id: row.category.id, name: row.category.name, slug: row.slug, parentId: row.category.parentId, sortOrder: row.sortOrder };
}

/** Sitemap entries: slugs + last-modified for published products, slug-bearing
 *  published categories and (Task 56) published storefront bundles. Query-light by design (sitemap.ts). */
export async function listSitemapEntries(orgId: string) {
  const [products, categories, bundles] = await Promise.all([
    db.ecommerceProductSettings.findMany({
      where: { orgId, published: true, product: { isActive: true } },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
    }),
    db.ecommerceCategorySettings.findMany({
      where: { orgId, published: true, slug: { not: null }, category: { isActive: true } },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
    }),
    db.bundle.findMany({
      where: { orgId, published: true, isActive: true, slug: { not: null } },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
    }),
  ]);
  return {
    products: products.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })),
    categories: categories.map((c) => ({ slug: c.slug!, updatedAt: c.updatedAt })),
    bundles: bundles.map((b) => ({ slug: b.slug!, updatedAt: b.updatedAt })),
  };
}

// ---------------------------------------------------------------------------
// Admin catalog reads + publish writes (route layer enforces permissions)
// ---------------------------------------------------------------------------

/**
 * Admin projection: products with their publish state — groundwork for the
 * Stage 2 publishing UI. Includes a suggested slug for products never
 * published. Cost/stock are NOT included here either (use the products API
 * for the operational view).
 */
export async function listAdminCatalog(orgId: string, q: string | undefined, page: number, pageSize: number) {
  const take = Math.min(100, Math.max(1, pageSize));
  const page_ = Math.max(1, page);
  const skip = (page_ - 1) * take;
  const filter =
    q && q.trim() !== ''
      ? {
          OR: [
            { name: { contains: q.trim(), mode: 'insensitive' as const } },
            { sku: { contains: q.trim(), mode: 'insensitive' as const } },
          ],
        }
      : {};
  const [rows, total] = await Promise.all([
    db.product.findMany({
      where: { orgId, isActive: true, ...filter },
      orderBy: { name: 'asc' },
      take,
      skip,
      select: {
        id: true,
        sku: true,
        name: true,
        brand: true,
        retailPrice: true,
        imageUrl: true,
        category: { select: { id: true, name: true } },
        ecommerceSettings: {
          select: {
            published: true,
            featured: true,
            slug: true,
            onlinePriceOverride: true,
            onlineDescription: true,
            seoTitle: true,
            seoDescription: true,
            sortOrder: true,
          },
        },
      },
    }),
    db.product.count({ where: { orgId, isActive: true, ...filter } }),
  ]);

  const items = rows.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    brand: p.brand,
    retailPrice: p.retailPrice,
    imageUrl: p.imageUrl,
    categoryName: p.category?.name ?? null,
    categoryId: p.category?.id ?? null,
    settings: p.ecommerceSettings
      ? { ...p.ecommerceSettings, suggestedSlug: p.ecommerceSettings.slug }
      : {
          published: false,
          featured: false,
          slug: null,
          onlinePriceOverride: null,
          onlineDescription: null,
          seoTitle: null,
          seoDescription: null,
          sortOrder: 0,
          suggestedSlug: slugify(p.name),
        },
  }));
  return { items, total, page: page_, pageSize: take };
}

export interface ProductPublishPatch {
  published?: boolean;
  featured?: boolean;
  slug?: string | null;
  onlineDescription?: string | null;
  onlinePriceOverride?: number | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  sortOrder?: number;
}

/** Upsert a product's publish settings with full validation. Throws ApiError
 *  on any invalid transition; returns the stored settings row. */
export async function upsertProductPublish(orgId: string, productId: string, patch: ProductPublishPatch) {
  const product = await db.product.findFirst({
    where: { id: productId, orgId },
    select: { id: true, name: true, isActive: true },
  });
  if (!product) throw new ApiError(404, 'PRODUCT_NOT_FOUND', 'Product not found in this organisation.');
  if (!product.isActive) throw new ApiError(400, 'PRODUCT_INACTIVE', 'Deactivated products cannot be published to the online shop.');

  const existing = await db.ecommerceProductSettings.findUnique({ where: { productId } });

  // Slug: keep stored → use provided → derive from the product name.
  let slug: string;
  if (patch.slug !== undefined && patch.slug !== null) {
    if (typeof patch.slug !== 'string' || !isValidSlug(patch.slug)) {
      throw new ApiError(400, 'INVALID_SLUG', 'Slugs must be 2–120 chars: lowercase letters, digits and single hyphens (no leading/trailing hyphen).');
    }
    const clash = await db.ecommerceProductSettings.findFirst({ where: { slug: patch.slug, productId: { not: productId } }, select: { id: true } });
    if (clash) throw new ApiError(409, 'SLUG_TAKEN', 'That slug is already used by another published product.');
    slug = patch.slug;
  } else if (existing) {
    slug = existing.slug;
  } else {
    slug = await suggestProductSlug(orgId, product.name, productId);
  }

  if (patch.onlinePriceOverride !== undefined && patch.onlinePriceOverride !== null) {
    if (!Number.isInteger(patch.onlinePriceOverride) || patch.onlinePriceOverride < 0) {
      throw new ApiError(400, 'INVALID_PRICE', 'The online price override must be a non-negative amount in pesewas (integer).');
    }
  }

  const merged = {
    published: patch.published ?? existing?.published ?? false,
    featured: patch.featured ?? existing?.featured ?? false,
    onlineDescription: patch.onlineDescription !== undefined ? patch.onlineDescription : (existing?.onlineDescription ?? null),
    onlinePriceOverride: patch.onlinePriceOverride !== undefined ? patch.onlinePriceOverride : (existing?.onlinePriceOverride ?? null),
    seoTitle: patch.seoTitle !== undefined ? patch.seoTitle : (existing?.seoTitle ?? null),
    seoDescription: patch.seoDescription !== undefined ? patch.seoDescription : (existing?.seoDescription ?? null),
    sortOrder: patch.sortOrder ?? existing?.sortOrder ?? 0,
  };

  return db.ecommerceProductSettings.upsert({
    where: { productId },
    update: { ...merged, slug },
    create: { orgId, productId, slug, ...merged },
  });
}

export interface CategoryPublishPatch {
  published?: boolean;
  slug?: string | null;
  sortOrder?: number;
}

export async function upsertCategoryPublish(orgId: string, categoryId: string, patch: CategoryPublishPatch) {
  const category = await db.category.findFirst({
    where: { id: categoryId, orgId },
    select: { id: true, name: true, isActive: true },
  });
  if (!category) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found in this organisation.');
  if (!category.isActive) throw new ApiError(400, 'CATEGORY_INACTIVE', 'Deactivated categories cannot be published to the online shop.');

  const existing = await db.ecommerceCategorySettings.findUnique({ where: { categoryId } });

  // Slug: provided → validate + uniqueness; publishing without one → derive
  // from the category name (legacy Stage 1 rows self-heal on next publish).
  let slug: string | null = existing?.slug ?? null;
  if (patch.slug !== undefined) {
    if (patch.slug === null) {
      slug = null;
    } else {
      const trimmed = typeof patch.slug === 'string' ? patch.slug.trim().toLowerCase() : '';
      if (!isValidSlug(trimmed)) {
        throw new ApiError(400, 'INVALID_SLUG', 'Slugs must be 2–120 chars: lowercase letters, digits and single hyphens (no leading/trailing hyphen).');
      }
      const clash = await db.ecommerceCategorySettings.findFirst({
        where: { slug: trimmed, categoryId: { not: categoryId } },
        select: { id: true },
      });
      if (clash) throw new ApiError(409, 'SLUG_TAKEN', 'That slug is already used by another published category.');
      slug = trimmed;
    }
  } else if (patch.published === true && !slug) {
    slug = await suggestCategorySlug(category.name, categoryId);
  }

  const merged = {
    published: patch.published ?? existing?.published ?? false,
    sortOrder: patch.sortOrder ?? existing?.sortOrder ?? 0,
  };
  return db.ecommerceCategorySettings.upsert({
    where: { categoryId },
    update: { ...merged, slug },
    create: { orgId, categoryId, slug, ...merged },
  });
}

export async function listAdminCategories(orgId: string) {
  const rows = await db.category.findMany({
    where: { orgId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: {
      id: true,
      name: true,
      parentId: true,
      ecommerceSettings: { select: { published: true, sortOrder: true, slug: true } },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    parentId: c.parentId,
    published: c.ecommerceSettings?.published ?? false,
    sortOrder: c.ecommerceSettings?.sortOrder ?? 0,
    slug: c.ecommerceSettings?.slug ?? null,
    suggestedSlug: c.ecommerceSettings?.slug ?? slugify(c.name),
  }));
}

// ---------------------------------------------------------------------------
// Task 61 — WhatsApp support contacts (admin-managed click-to-chat)
// ---------------------------------------------------------------------------

/** The public projection of one WhatsApp support contact (storefront-safe). */
export type ShopSupportContactPublic = {
  id: string;
  label: string;
  /** wa.me number — digits only, international form (e.g. 233240000000). */
  phone: string;
  /** optional per-contact prefilled-message override (null = the shop default). */
  message: string | null;
};

/** Active support contacts, ordered as the admin arranged them. */
export async function listShopSupportContacts(orgId: string): Promise<ShopSupportContactPublic[]> {
  const rows = await db.shopSupportContact.findMany({
    where: { orgId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, label: true, phone: true, message: true },
  });
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    phone: r.phone,
    message: r.message?.trim() ? r.message.trim() : null,
  }));
}

/** The prefilled message a customer lands in WhatsApp with (contact override → shop default). */
export function supportWhatsappMessage(contactMessage: string | null, configMessage: string): string {
  if (contactMessage && contactMessage.trim()) return contactMessage.trim();
  if (configMessage && configMessage.trim()) return configMessage.trim();
  return DEFAULT_WHATSAPP_MESSAGE;
}
