// Repent Enterprise — e-commerce catalog service (Stage 1 foundation).
// Developed and Powered by KINGTECH PLC.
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

import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';

export const SHOP_SETTING_KEY = 'ecommerce';

// ---------------------------------------------------------------------------
// Shop configuration (Setting key 'ecommerce', JSON — mirrors 'notifications')
// ---------------------------------------------------------------------------

export interface ShopConfig {
  /** master switch: when false the public shop renders its "coming soon" state */
  enabled: boolean;
}

const DEFAULT_SHOP_CONFIG: ShopConfig = { enabled: false };

export async function getShopConfig(orgId: string): Promise<ShopConfig> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
  if (!row) return { ...DEFAULT_SHOP_CONFIG };
  try {
    const v = JSON.parse(row.value);
    return { enabled: typeof v?.enabled === 'boolean' ? v.enabled : false };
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

// ---------------------------------------------------------------------------
// Public catalog reads
// ---------------------------------------------------------------------------

export type PublicProductSort = 'featured' | 'name' | 'price-asc' | 'price-desc';

export interface ListPublicProductsOptions {
  q?: string;
  categoryId?: string;
  featured?: boolean;
  sort?: PublicProductSort;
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

export async function listPublicProducts(orgId: string, opts: ListPublicProductsOptions) {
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

  // Availability as an honest BOOLEAN only — no stock figures leave the system.
  const ids = rows.map((r) => r.product.id);
  const sums = ids.length
    ? await db.inventoryBalance.groupBy({ by: ['productId'], where: { productId: { in: ids } }, _sum: { quantity: true, reserved: true } })
    : [];
  const stock = new Map(sums.map((s) => [s.productId, (s._sum.quantity ?? 0) - (s._sum.reserved ?? 0) > 0]));

  const items = rows
    .filter((r) => r.product.isActive)
    .map((r) => toPublicProduct(r, r.product.trackStock ? (stock.get(r.product.id) ?? false) : true));
  if (opts.sort === 'price-asc') items.sort((a, b) => a.price - b.price);
  else if (opts.sort === 'price-desc') items.sort((a, b) => b.price - a.price);
  else if (opts.sort === 'name') items.sort((a, b) => a.name.localeCompare(b.name));

  return { items, total, page, pageSize: take };
}

function toPublicProduct(row: SettingsRow, inStock: boolean) {
  return {
    slug: row.slug,
    name: row.product.name,
    brand: row.product.brand,
    unit: row.product.unit,
    price: effectivePrice(row), // integer pesewas, server-computed
    description: row.onlineDescription ?? row.product.description,
    imageUrl: row.product.imageUrl,
    featured: row.featured,
    categoryName: row.product.category?.name ?? null,
    categoryId: row.product.category?.id ?? null,
    inStock,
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
  return toPublicProduct(row, inStock);
}

export async function listPublicCategories(orgId: string) {
  const rows = await db.ecommerceCategorySettings.findMany({
    where: { orgId, published: true, category: { isActive: true } },
    orderBy: [{ sortOrder: 'asc' }, { category: { name: 'asc' } }],
    select: {
      sortOrder: true,
      category: { select: { id: true, name: true, parentId: true, isActive: true } },
    },
  });
  return rows.map((r) => ({ id: r.category.id, name: r.category.name, parentId: r.category.parentId, sortOrder: r.sortOrder }));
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
  sortOrder?: number;
}

export async function upsertCategoryPublish(orgId: string, categoryId: string, patch: CategoryPublishPatch) {
  const category = await db.category.findFirst({ where: { id: categoryId, orgId }, select: { id: true, isActive: true } });
  if (!category) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found in this organisation.');
  if (!category.isActive) throw new ApiError(400, 'CATEGORY_INACTIVE', 'Deactivated categories cannot be published to the online shop.');

  const existing = await db.ecommerceCategorySettings.findUnique({ where: { categoryId } });
  const merged = {
    published: patch.published ?? existing?.published ?? false,
    sortOrder: patch.sortOrder ?? existing?.sortOrder ?? 0,
  };
  return db.ecommerceCategorySettings.upsert({
    where: { categoryId },
    update: merged,
    create: { orgId, categoryId, ...merged },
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
      ecommerceSettings: { select: { published: true, sortOrder: true } },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    parentId: c.parentId,
    published: c.ecommerceSettings?.published ?? false,
    sortOrder: c.ecommerceSettings?.sortOrder ?? 0,
  }));
}
