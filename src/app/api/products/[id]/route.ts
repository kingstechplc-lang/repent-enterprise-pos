// Repent Enterprise — product detail (variants, stock by location, recent movements)
// and update (with SKU-lock + deactivation guards). No delete: deactivate via PATCH.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { hasPermission } from '@/lib/permissions';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const priceField = (label: string) =>
  z.number().int(`${label} must be an integer amount of pesewas.`).min(0, `${label} cannot be negative.`).max(1_000_000_000, `${label} is too large.`);

const nullablePrice = (label: string) =>
  z.preprocess((v) => (v === '' ? null : v), priceField(label).nullish());

/** Image URL: an http(s) URL, or a relative /api/images/... path (DATABASE provider uploads). */
const imageUrlField = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
  z.string().max(2048, 'Image URL is too long.')
    .refine((s) => s === null || /^https?:\/\//i.test(s) || s.startsWith('/api/images/'), {
      message: 'Image URL must start with http://, https:// or /api/images/.',
    })
    .nullish(),
);

async function loadProduct(orgId: string, id: string) {
  const product = await db.product.findUnique({ where: { id } });
  if (!product || product.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
  return product;
}

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const product = await loadProduct(ctx.user.orgId!, ctx.params.id);

  const [category, taxCategory, variants, balances, movements] = await Promise.all([
    product.categoryId
      ? db.category.findUnique({ where: { id: product.categoryId }, include: { parent: { select: { name: true } } } })
      : Promise.resolve(null),
    product.taxCategoryId
      ? db.taxCategory.findUnique({ where: { id: product.taxCategoryId }, select: { id: true, name: true, rateBp: true } })
      : Promise.resolve(null),
    db.productVariant.findMany({ where: { productId: product.id }, orderBy: { sku: 'asc' } }),
    db.inventoryBalance.findMany({
      where: { productId: product.id },
      include: { location: { include: { branch: { select: { name: true } }, warehouse: { select: { name: true } } } } },
      orderBy: { quantity: 'desc' },
    }),
    db.stockMovement.findMany({
      where: { productId: product.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { user: { select: { name: true } }, location: { select: { name: true } } },
    }),
  ]);

  const stockTotal = balances.reduce((s, b) => s + b.quantity, 0);
  const reservedTotal = balances.reduce((s, b) => s + b.reserved, 0);
  const showCost = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'inventory.view');

  return {
    id: product.id,
    sku: product.sku,
    barcode: product.barcode,
    name: product.name,
    description: product.description,
    brand: product.brand,
    manufacturer: product.manufacturer,
    unit: product.unit,
    categoryId: product.categoryId,
    categoryName: category?.name ?? null,
    categoryParent: category?.parent?.name ?? null,
    taxCategoryId: taxCategory?.id ?? null,
    taxCategoryName: taxCategory?.name ?? null,
    taxRateBp: taxCategory?.rateBp ?? null,
    ...(showCost ? { costPrice: product.costPrice } : {}),
    retailPrice: product.retailPrice,
    wholesalePrice: product.wholesalePrice,
    trackStock: product.trackStock,
    trackBatches: product.trackBatches,
    reorderLevel: product.reorderLevel,
    imageUrl: product.imageUrl,
    isActive: product.isActive,
    isbn10: product.isbn10,
    isbn13: product.isbn13,
    author: product.author,
    publisher: product.publisher,
    edition: product.edition,
    publicationYear: product.publicationYear,
    language: product.language,
    sizeLabel: product.sizeLabel,
    ageRange: product.ageRange,
    storageInstructions: product.storageInstructions,
    stageTag: product.stageTag,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    stockTotal,
    reservedTotal,
    availableTotal: stockTotal - reservedTotal,
    isLowStock: product.trackStock && product.reorderLevel > 0 ? stockTotal <= product.reorderLevel : false,
    variants: variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      barcode: v.barcode,
      attributes: safeParse(v.attributes),
      ...(showCost ? { priceOverride: v.priceOverride, costOverride: v.costOverride } : { priceOverride: v.priceOverride }),
      isActive: v.isActive,
    })),
    balances: balances.map((b) => ({
      id: b.id,
      location: b.location.name,
      code: b.location.code,
      type: b.location.type,
      branch: b.location.branch?.name ?? null,
      warehouse: b.location.warehouse?.name ?? null,
      quantity: b.quantity,
      reserved: b.reserved,
    })),
    movements: movements.map((m) => ({
      id: m.id,
      type: m.type,
      quantity: m.quantity,
      balanceAfter: m.balanceAfter,
      reason: m.reason,
      refType: m.refType,
      refId: m.refId,
      variantId: m.variantId,
      location: m.location.name,
      user: m.user?.name ?? 'System',
      createdAt: m.createdAt,
    })),
  };
});

function safeParse(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export const PATCH = route({ permission: 'products.update' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const existing = await loadProduct(orgId, id);

  const schema = z.object({
    name: z.string().trim().min(1, 'Product name is required.').max(200, 'Name must be at most 200 characters.').optional(),
    sku: z.string().trim().min(1, 'SKU is required.').max(60, 'SKU must be at most 60 characters.').optional(),
    barcode: optStr(60),
    description: optStr(2000),
    brand: optStr(120),
    manufacturer: optStr(120),
    unit: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
      z.string().min(1).max(30).nullish(),
    ),
    categoryId: z.string().nullish(),
    costPrice: priceField('Cost price').optional(),
    retailPrice: priceField('Retail price').optional(),
    wholesalePrice: nullablePrice('Wholesale price'),
    taxCategoryId: z.string().nullish(),
    trackStock: z.boolean().optional(),
    trackBatches: z.boolean().optional(),
    reorderLevel: z.number().int('Reorder level must be a whole number.').min(0, 'Reorder level cannot be negative.').max(10_000_000).optional(),
    imageUrl: imageUrlField,
    isActive: z.boolean().optional(),
    isbn10: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
      z.string().regex(/^\d{9}[\dXx]$/, 'ISBN-10 must be exactly 10 characters (digits, optionally ending with X).').nullish(),
    ),
    isbn13: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
      z.string().regex(/^\d{13}$/, 'ISBN-13 must be exactly 13 digits.').nullish(),
    ),
    author: optStr(160),
    publisher: optStr(160),
    edition: optStr(60),
    publicationYear: optStr(10),
    language: optStr(60),
    sizeLabel: optStr(60),
    ageRange: optStr(60),
    storageInstructions: optStr(500),
    stageTag: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
      z.enum(['antenatal', 'postnatal', 'infant']).nullish(),
    ),
  });
  const input = validate(schema, ctx.body);

  const changed: string[] = [];
  const data: Prisma.ProductUpdateInput = {};

  const track = <T,>(key: string, from: unknown, to: T): T => {
    if (from !== to) changed.push(key);
    return to;
  };

  if (input.name !== undefined) data.name = track('name', existing.name, input.name);
  if (input.sku !== undefined) data.sku = track('sku', existing.sku, input.sku);
  if (input.barcode !== undefined) data.barcode = track('barcode', existing.barcode, input.barcode ?? null);
  if (input.description !== undefined) data.description = track('description', existing.description, input.description ?? null);
  if (input.brand !== undefined) data.brand = track('brand', existing.brand, input.brand ?? null);
  if (input.manufacturer !== undefined) data.manufacturer = track('manufacturer', existing.manufacturer, input.manufacturer ?? null);
  if (input.unit !== undefined && input.unit !== null) data.unit = track('unit', existing.unit, input.unit);
  if (input.costPrice !== undefined) data.costPrice = track('costPrice', existing.costPrice, input.costPrice);
  if (input.retailPrice !== undefined) data.retailPrice = track('retailPrice', existing.retailPrice, input.retailPrice);
  if (input.wholesalePrice !== undefined) data.wholesalePrice = track('wholesalePrice', existing.wholesalePrice, input.wholesalePrice ?? null);
  if (input.trackStock !== undefined) data.trackStock = track('trackStock', existing.trackStock, input.trackStock);
  if (input.trackBatches !== undefined) data.trackBatches = track('trackBatches', existing.trackBatches, input.trackBatches);
  if (input.reorderLevel !== undefined) data.reorderLevel = track('reorderLevel', existing.reorderLevel, input.reorderLevel);
  if (input.imageUrl !== undefined) data.imageUrl = track('imageUrl', existing.imageUrl, input.imageUrl ?? null);
  if (input.isbn10 !== undefined) data.isbn10 = track('isbn10', existing.isbn10, input.isbn10 ?? null);
  if (input.isbn13 !== undefined) data.isbn13 = track('isbn13', existing.isbn13, input.isbn13 ?? null);
  if (input.author !== undefined) data.author = track('author', existing.author, input.author ?? null);
  if (input.publisher !== undefined) data.publisher = track('publisher', existing.publisher, input.publisher ?? null);
  if (input.edition !== undefined) data.edition = track('edition', existing.edition, input.edition ?? null);
  if (input.publicationYear !== undefined) data.publicationYear = track('publicationYear', existing.publicationYear, input.publicationYear ?? null);
  if (input.language !== undefined) data.language = track('language', existing.language, input.language ?? null);
  if (input.sizeLabel !== undefined) data.sizeLabel = track('sizeLabel', existing.sizeLabel, input.sizeLabel ?? null);
  if (input.ageRange !== undefined) data.ageRange = track('ageRange', existing.ageRange, input.ageRange ?? null);
  if (input.storageInstructions !== undefined) data.storageInstructions = track('storageInstructions', existing.storageInstructions, input.storageInstructions ?? null);
  if (input.stageTag !== undefined) data.stageTag = track('stageTag', existing.stageTag, input.stageTag ?? null);

  // ---- SKU change guard: products with sales history keep their SKU forever ----
  if (input.sku !== undefined && input.sku !== existing.sku) {
    const saleLineCount = await db.saleLine.count({ where: { productId: id } });
    if (saleLineCount > 0) {
      throw new ApiError(409, 'SKU_LOCKED', `SKU cannot be changed: this product has ${saleLineCount} sale line${saleLineCount === 1 ? '' : 's'} on record. Create a new product instead.`);
    }
    const duplicate = await db.product.findFirst({ where: { orgId, sku: input.sku, id: { not: id } } });
    if (duplicate) throw new ApiError(409, 'DUPLICATE_SKU', `A product with SKU "${input.sku}" already exists. SKUs must be unique.`);
  }

  // ---- Category / tax category references ----
  if (input.categoryId !== undefined) {
    if (input.categoryId) {
      const cat = await db.category.findUnique({ where: { id: input.categoryId } });
      if (!cat || cat.orgId !== orgId) throw new ApiError(400, 'INVALID_CATEGORY', 'Selected category was not found.');
      data.category = { connect: { id: input.categoryId } };
    } else {
      data.category = { disconnect: {} };
    }
    if (existing.categoryId !== (input.categoryId ?? null)) changed.push('categoryId');
  }
  if (input.taxCategoryId !== undefined) {
    if (input.taxCategoryId) {
      const tax = await db.taxCategory.findUnique({ where: { id: input.taxCategoryId } });
      if (!tax || tax.orgId !== orgId) throw new ApiError(400, 'INVALID_TAX_CATEGORY', 'Selected tax category was not found.');
      data.taxCategory = { connect: { id: input.taxCategoryId } };
    } else {
      data.taxCategory = { disconnect: {} };
    }
    if (existing.taxCategoryId !== (input.taxCategoryId ?? null)) changed.push('taxCategoryId');
  }

  // ---- Deactivation guard: no stock may remain on hand anywhere in the org ----
  if (input.isActive === false && existing.isActive) {
    const onHand = await db.inventoryBalance.aggregate({
      where: { productId: id },
      _sum: { quantity: true },
    });
    const qty = onHand._sum.quantity ?? 0;
    if (qty > 0) {
      throw new ApiError(409, 'STOCK_ON_HAND', `Cannot deactivate "${existing.name}": ${qty} unit${qty === 1 ? '' : 's'} remain on hand. Transfer or write off the stock first.`);
    }
    changed.push('isActive');
  } else if (input.isActive === true && !existing.isActive) {
    changed.push('isActive');
  }
  if (input.isActive !== undefined && input.isActive !== existing.isActive) data.isActive = input.isActive;

  if (changed.length === 0) return { id, changed: [] };

  try {
    await db.product.update({ where: { id }, data });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'DUPLICATE_SKU', `A product with SKU "${input.sku}" already exists. SKUs must be unique.`);
    }
    throw err;
  }

  await audit({
    orgId, userId: ctx.user.id, action: 'product.updated', entityType: 'Product', entityId: id,
    meta: { changed, ...(changed.includes('sku') ? { skuFrom: existing.sku, skuTo: input.sku } : {}) },
  });
  return { id, changed };
});
