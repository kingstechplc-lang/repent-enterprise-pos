// Repent Enterprise — product variants: list + add (SKU unique within product).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const MAX_ATTRIBUTES_JSON = 4000;

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const product = await db.product.findUnique({ where: { id: ctx.params.id } });
  if (!product || product.orgId !== ctx.user.orgId) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');

  const variants = await db.productVariant.findMany({
    where: { productId: product.id },
    orderBy: { sku: 'asc' },
  });
  return {
    items: variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      barcode: v.barcode,
      attributes: safeParse(v.attributes),
      priceOverride: v.priceOverride,
      costOverride: v.costOverride,
      isActive: v.isActive,
    })),
  };
});

export const POST = route({ permission: 'products.update' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const product = await db.product.findUnique({ where: { id: ctx.params.id } });
  if (!product || product.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');

  const schema = z.object({
    sku: z.string().trim().min(1, 'Variant SKU is required.').max(60, 'SKU must be at most 60 characters.'),
    barcode: z.preprocess(
      (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
      z.string().max(60, 'Barcode must be at most 60 characters.').nullish(),
    ),
    attributes: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    priceOverride: z.number().int('Price override must be an integer amount of pesewas.').min(0, 'Price override cannot be negative.').max(1_000_000_000).nullish(),
    costOverride: z.number().int('Cost override must be an integer amount of pesewas.').min(0, 'Cost override cannot be negative.').max(1_000_000_000).nullish(),
  });
  const input = validate(schema, ctx.body);

  // Normalize attributes: trim keys/values, drop empties, cap JSON size.
  const attributes: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.attributes ?? {})) {
    const key = k.trim();
    if (!key) continue;
    attributes[key] = String(v).trim().slice(0, 200);
  }
  const attributesJson = JSON.stringify(attributes);
  if (attributesJson.length > MAX_ATTRIBUTES_JSON) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Variant attributes are too large.');
  }

  // SKU must be unique within the product (explicit check + P2002 catch).
  const duplicate = await db.productVariant.findUnique({
    where: { productId_sku: { productId: product.id, sku: input.sku } },
  });
  if (duplicate) {
    throw new ApiError(409, 'DUPLICATE_VARIANT_SKU', `Variant SKU "${input.sku}" already exists on this product.`);
  }

  try {
    const variant = await db.productVariant.create({
      data: {
        productId: product.id,
        sku: input.sku,
        barcode: input.barcode ?? null,
        attributes: attributesJson,
        priceOverride: input.priceOverride ?? null,
        costOverride: input.costOverride ?? null,
      },
    });
    await audit({
      orgId, userId: ctx.user.id, action: 'product.variant_added', entityType: 'Product', entityId: product.id,
      meta: { variantId: variant.id, variantSku: variant.sku, productSku: product.sku, attributes },
    });
    return { id: variant.id, sku: variant.sku };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ApiError(409, 'DUPLICATE_VARIANT_SKU', `Variant SKU "${input.sku}" already exists on this product.`);
    }
    throw err;
  }
});

function safeParse(json: string): Record<string, string> {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
