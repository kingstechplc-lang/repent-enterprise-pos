// Repent Enterprise — bundles: kit products assembled at sale time.
// Bundles without own stock deplete their components' stock when sold
// (hasOwnStock is deliberately unsupported at this stage — honest 400).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const componentSchema = z.object({
  productId: z.string().min(1, 'Component product is required.'),
  qty: z.number().int().min(1, 'Component quantity must be at least 1.').max(1000, 'Component quantity is too large.'),
});

export const bundleCreateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120, 'Name must be at most 120 characters.'),
  sku: optStr(64),
  price: z.number().int('Price must be an integer amount of pesewas.').min(1, 'Bundle price must be greater than zero.').max(1_000_000_000, 'Price is too large.'),
  description: optStr(500),
  hasOwnStock: z.boolean().default(false),
  components: z.array(componentSchema).min(1, 'A bundle needs at least one component.').max(50, 'A bundle can have at most 50 components.'),
}).superRefine((data, ctx) => {
  const seen = new Set<string>();
  for (const c of data.components) {
    if (seen.has(c.productId)) {
      ctx.addIssue({ code: 'custom', path: ['components'], message: 'Each product may appear only once in a bundle — adjust its quantity instead.' });
      break;
    }
    seen.add(c.productId);
  }
});

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 50);

  const active = sp.get('active'); // 'true' | 'false' | absent = all
  const q = sp.get('q')?.trim() ?? '';
  const where = {
    orgId,
    ...(active === 'true' ? { isActive: true } : active === 'false' ? { isActive: false } : {}),
    ...(q ? { name: { contains: q, mode: 'insensitive' } } : {}),
  };

  const [rows, total] = await Promise.all([
    db.bundle.findMany({
      where,
      orderBy: { name: 'asc' },
      take, skip,
      include: { components: { include: { product: { select: { id: true, name: true, sku: true, costPrice: true, retailPrice: true, isActive: true } } } } },
    }),
    db.bundle.count({ where }),
  ]);

  const items = rows.map((b) => {
    const componentCost = b.components.reduce((sum, c) => sum + c.qty * c.product.costPrice, 0);
    const componentRetail = b.components.reduce((sum, c) => sum + c.qty * c.product.retailPrice, 0);
    return {
      id: b.id,
      name: b.name,
      sku: b.sku,
      price: b.price,
      description: b.description,
      hasOwnStock: b.hasOwnStock,
      isActive: b.isActive,
      componentCount: b.components.length,
      components: b.components.map((c) => ({
        id: c.id,
        productId: c.product.id,
        productName: c.product.name,
        sku: c.product.sku,
        qty: c.qty,
        costPrice: c.product.costPrice,
        retailPrice: c.product.retailPrice,
        productActive: c.product.isActive,
      })),
      componentCost,
      componentRetail,
      margin: b.price - componentCost,
      marginBp: componentCost > 0 ? Math.round(((b.price - componentCost) / componentCost) * 10000) : null,
    };
  });

  return listResponse(items, total, page, pageSize);
});

export const POST = route({ permission: 'promotions.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(bundleCreateSchema, ctx.body);

  if (data.hasOwnStock) {
    throw new ApiError(400, 'NOT_SUPPORTED', 'Bundles with their own stock are not supported yet. Keep component-based bundles — component stock is depleted at sale time.');
  }

  // Components must exist in this org.
  const productIds = [...new Set(data.components.map((c) => c.productId))];
  const products = await db.product.findMany({ where: { orgId, id: { in: productIds } }, select: { id: true, costPrice: true, name: true } });
  if (products.length !== productIds.length) {
    throw new ApiError(400, 'PRODUCT_INVALID', 'One or more component products do not exist.');
  }
  const productMap = new Map(products.map((p) => [p.id, p]));

  // SKU (when provided) must not collide with another bundle or a catalog product.
  if (data.sku) {
    const [dupeBundle, dupeProduct] = await Promise.all([
      db.bundle.findFirst({ where: { orgId, sku: data.sku } }),
      db.product.findFirst({ where: { orgId, sku: data.sku } }),
    ]);
    if (dupeBundle || dupeProduct) {
      throw new ApiError(409, 'SKU_TAKEN', `SKU "${data.sku}" is already in use.`);
    }
  }

  const componentCost = data.components.reduce((sum, c) => sum + c.qty * (productMap.get(c.productId)?.costPrice ?? 0), 0);

  const bundle = await db.bundle.create({
    data: {
      orgId,
      name: data.name,
      sku: data.sku ?? null,
      price: data.price,
      description: data.description ?? null,
      hasOwnStock: false,
      components: {
        create: data.components.map((c) => ({ productId: c.productId, qty: c.qty })),
      },
    },
    include: { components: true },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'bundle.created',
    entityType: 'Bundle',
    entityId: bundle.id,
    meta: {
      name: bundle.name,
      sku: bundle.sku,
      price: bundle.price,
      componentCost,
      margin: bundle.price - componentCost,
      components: bundle.components.map((c) => ({ productId: c.productId, qty: c.qty })),
    },
  });

  return {
    id: bundle.id,
    name: bundle.name,
    price: bundle.price,
    componentCount: bundle.components.length,
    margin: bundle.price - componentCost,
  };
});
