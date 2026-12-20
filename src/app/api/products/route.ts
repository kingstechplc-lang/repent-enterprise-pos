// Repent Enterprise — products: paginated org catalog list (search, category subtree
// filter, active filter, live stock totals with low-stock indicator) + product creation.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { hasPermission } from '@/lib/permissions';
import { db } from '@/lib/db';

/** Trimmed optional string: '' normalizes to null. */
const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const priceField = (label: string) =>
  z.number().int(`${label} must be an integer amount of pesewas.`).min(0, `${label} cannot be negative.`).max(1_000_000_000, `${label} is too large.`);

/** Image URL: an http(s) URL, or a relative /api/images/... path (DATABASE provider uploads). */
const imageUrlField = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
  z.string().max(2048, 'Image URL is too long.')
    .refine((s) => s === null || /^https?:\/\//i.test(s) || s.startsWith('/api/images/'), {
      message: 'Image URL must start with http://, https:// or /api/images/.',
    })
    .nullish(),
);

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const q = ctx.searchParams.get('q')?.trim() ?? '';
  const categoryId = ctx.searchParams.get('categoryId');
  const active = ctx.searchParams.get('active'); // 'true' | 'false' | absent = all
  const { take, skip, page, pageSize } = pagination(ctx.searchParams, 25);

  // Category filter includes the category's own subcategories (two-level tree).
  let categoryIds: string[] | null = null;
  if (categoryId) {
    const cat = await db.category.findUnique({ where: { id: categoryId } });
    if (!cat || cat.orgId !== orgId) return listResponse([], 0, page, pageSize);
    const children = await db.category.findMany({ where: { parentId: cat.id }, select: { id: true } });
    categoryIds = [cat.id, ...children.map((c) => c.id)];
  }

  const where: Prisma.ProductWhereInput = {
    orgId,
    ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
    ...(active === 'true' ? { isActive: true } : active === 'false' ? { isActive: false } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }, { barcode: { contains: q, mode: 'insensitive' } }] } : {}),
  };

  const [rows, total] = await Promise.all([
    db.product.findMany({
      where,
      orderBy: { name: 'asc' },
      take, skip,
      include: {
        category: { include: { parent: { select: { name: true } } } },
        taxCategory: { select: { id: true, name: true, rateBp: true } },
      },
    }),
    db.product.count({ where }),
  ]);

  // Org-wide stock totals for this page (all locations).
  const ids = rows.map((r) => r.id);
  const sums = ids.length
    ? await db.inventoryBalance.groupBy({
        by: ['productId'],
        where: { productId: { in: ids } },
        _sum: { quantity: true, reserved: true },
      })
    : [];
  const stock = new Map(sums.map((s) => [s.productId, { qty: s._sum.quantity ?? 0, res: s._sum.reserved ?? 0 }]));

  const showCost = hasPermission(ctx.user.permissions, ctx.user.isSuperAdmin, 'inventory.view');

  return listResponse(
    rows.map((p) => {
      const s = stock.get(p.id) ?? { qty: 0, res: 0 };
      return {
        id: p.id,
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        brand: p.brand,
        manufacturer: p.manufacturer,
        unit: p.unit,
        categoryId: p.categoryId,
        categoryName: p.category?.name ?? null,
        categoryParent: p.category?.parent?.name ?? null,
        taxCategoryId: p.taxCategory?.id ?? null,
        taxCategoryName: p.taxCategory?.name ?? null,
        taxRateBp: p.taxCategory?.rateBp ?? null,
        ...(showCost ? { costPrice: p.costPrice } : {}),
        retailPrice: p.retailPrice,
        wholesalePrice: p.wholesalePrice,
        trackStock: p.trackStock,
        trackBatches: p.trackBatches,
        reorderLevel: p.reorderLevel,
        imageUrl: p.imageUrl,
        isActive: p.isActive,
        stockTotal: s.qty,
        reservedTotal: s.res,
        isLowStock: p.trackStock && p.reorderLevel > 0 ? s.qty <= p.reorderLevel : false,
      };
    }),
    total, page, pageSize,
  );
});

export const POST = route({ permission: 'products.create' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const schema = z.object({
    name: z.string().trim().min(1, 'Product name is required.').max(200, 'Name must be at most 200 characters.'),
    sku: z.string().trim().min(1, 'SKU is required.').max(60, 'SKU must be at most 60 characters.'),
    barcode: optStr(60),
    description: optStr(2000),
    brand: optStr(120),
    manufacturer: optStr(120),
    unit: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
      z.string().min(1).max(30).optional(),
    ),
    categoryId: z.string().nullish(),
    costPrice: priceField('Cost price').default(0),
    retailPrice: priceField('Retail price').default(0),
    wholesalePrice: priceField('Wholesale price').nullish(),
    taxCategoryId: z.string().nullish(),
    trackStock: z.boolean().optional(),
    trackBatches: z.boolean().optional(),
    reorderLevel: z.number().int('Reorder level must be a whole number.').min(0, 'Reorder level cannot be negative.').max(10_000_000).default(0),
    imageUrl: imageUrlField,
    // Bookshop fields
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
    // Mother & babycare fields
    sizeLabel: optStr(60),
    ageRange: optStr(60),
    storageInstructions: optStr(500),
    stageTag: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
      z.enum(['antenatal', 'postnatal', 'infant']).nullish(),
    ),
  });
  const input = validate(schema, ctx.body);

  // Category must belong to this org.
  if (input.categoryId) {
    const cat = await db.category.findUnique({ where: { id: input.categoryId } });
    if (!cat || cat.orgId !== orgId) throw new ApiError(400, 'INVALID_CATEGORY', 'Selected category was not found.');
  }

  // Tax category: explicit id must be valid; when omitted (undefined), fall back to the
  // org's default tax category.
  let taxCategoryId: string | null = input.taxCategoryId ?? null;
  if (input.taxCategoryId === undefined) {
    const def = await db.taxCategory.findFirst({ where: { orgId, isDefault: true }, select: { id: true } });
    taxCategoryId = def?.id ?? null;
  } else if (input.taxCategoryId) {
    const tax = await db.taxCategory.findUnique({ where: { id: input.taxCategoryId } });
    if (!tax || tax.orgId !== orgId) throw new ApiError(400, 'INVALID_TAX_CATEGORY', 'Selected tax category was not found.');
  }

  try {
    const created = await db.product.create({
      data: {
        orgId,
        categoryId: input.categoryId ?? null,
        sku: input.sku,
        barcode: input.barcode ?? null,
        name: input.name,
        description: input.description ?? null,
        brand: input.brand ?? null,
        manufacturer: input.manufacturer ?? null,
        unit: input.unit ?? 'pcs',
        costPrice: input.costPrice,
        retailPrice: input.retailPrice,
        wholesalePrice: input.wholesalePrice ?? null,
        taxCategoryId,
        trackStock: input.trackStock ?? true,
        trackBatches: input.trackBatches ?? false,
        reorderLevel: input.reorderLevel,
        imageUrl: input.imageUrl ?? null,
        isbn10: input.isbn10 ?? null,
        isbn13: input.isbn13 ?? null,
        author: input.author ?? null,
        publisher: input.publisher ?? null,
        edition: input.edition ?? null,
        publicationYear: input.publicationYear ?? null,
        language: input.language ?? null,
        sizeLabel: input.sizeLabel ?? null,
        ageRange: input.ageRange ?? null,
        storageInstructions: input.storageInstructions ?? null,
        stageTag: input.stageTag ?? null,
      },
    });
    await audit({
      orgId, userId: ctx.user.id, action: 'product.created', entityType: 'Product', entityId: created.id,
      meta: { sku: created.sku, name: created.name },
    });
    return { id: created.id, sku: created.sku, name: created.name };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'DUPLICATE_SKU', `A product with SKU "${input.sku}" already exists. SKUs must be unique.`);
    }
    throw err;
  }
});
