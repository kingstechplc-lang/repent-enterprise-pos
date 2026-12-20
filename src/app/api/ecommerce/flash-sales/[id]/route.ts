// Repent Enterprise — admin FLASH SALE item API (Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// PATCH  (ecommerce.catalog.manage) — partial update (name, window, active
//        toggle) and, when `items` is provided, a wholesale replace of the
//        sale's product rows (same real-discount validation as creation).
// DELETE (ecommerce.catalog.manage) — remove the sale. Placed orders keep
//        their snapshotted prices forever; open carts simply re-price to the
//        regular effective price on the next read (honest, immediate).
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';

const itemInSchema = z.object({
  productId: z.string().min(1),
  salePrice: z.coerce.number().int().min(1).max(1_000_000_000),
});

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    startsAt: z.string().trim().min(4).max(40).optional(),
    endsAt: z.string().trim().min(4).max(40).optional(),
    active: z.boolean().optional(),
    items: z.array(itemInSchema).min(1).max(100).optional(),
  })
  .superRefine((v, ctx) => {
    const start = v.startsAt !== undefined ? new Date(v.startsAt) : null;
    const end = v.endsAt !== undefined ? new Date(v.endsAt) : null;
    if (start !== null && Number.isNaN(start.getTime())) ctx.addIssue({ code: 'custom', message: 'The start date is not valid.' });
    if (end !== null && Number.isNaN(end.getTime())) ctx.addIssue({ code: 'custom', message: 'The end date is not valid.' });
    if (v.items) {
      const seen = new Set<string>();
      for (const it of v.items) {
        if (seen.has(it.productId)) {
          ctx.addIssue({ code: 'custom', message: 'Each product may appear once in a sale — pick one price for it.' });
          break;
        }
        seen.add(it.productId);
      }
    }
  });

async function validateItems(
  orgId: string,
  items: { productId: string; salePrice: number }[],
  flashSaleId: string
) {
  const ids = [...new Set(items.map((i) => i.productId))];
  const products = await db.product.findMany({
    where: { orgId, id: { in: ids }, isActive: true },
    select: {
      id: true,
      name: true,
      retailPrice: true,
      ecommerceSettings: { select: { published: true, onlinePriceOverride: true } },
    },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows: { flashSaleId: string; orgId: string; productId: string; salePrice: number }[] = [];
  for (const item of items) {
    const p = byId.get(item.productId);
    if (!p) throw new ApiError(400, 'PRODUCT_INVALID', 'One or more sale products do not exist in this organisation.');
    if (p.ecommerceSettings?.published !== true) {
      throw new ApiError(400, 'PRODUCT_NOT_PUBLISHED', `"${p.name}" is not published to the online shop — publish it first.`);
    }
    const regular = p.ecommerceSettings.onlinePriceOverride ?? p.retailPrice;
    if (item.salePrice >= regular) {
      throw new ApiError(400, 'NOT_A_DISCOUNT', `"${p.name}" — the sale price must be below its regular price.`);
    }
    rows.push({ flashSaleId, orgId, productId: item.productId, salePrice: item.salePrice });
  }
  return rows;
}

export const PATCH = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const input = validate(patchSchema, ctx.body);

  const existing = await db.flashSale.findFirst({ where: { id, orgId }, select: { id: true, name: true, startsAt: true, endsAt: true, isActive: true } });
  if (!existing) throw new ApiError(404, 'FLASH_SALE_NOT_FOUND', 'That flash sale was not found.');

  const startsAt = input.startsAt !== undefined ? new Date(input.startsAt) : existing.startsAt;
  const endsAt = input.endsAt !== undefined ? new Date(input.endsAt) : existing.endsAt;
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The sale window dates are not valid.');
  }
  if (startsAt >= endsAt) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'The sale must start before it ends.');
  }

  const itemRows = input.items ? await validateItems(orgId, input.items, id) : null;

  await db.$transaction(async (tx) => {
    await tx.flashSale.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        startsAt,
        endsAt,
        ...(input.active !== undefined ? { isActive: input.active } : {}),
      },
    });
    if (itemRows) {
      await tx.flashSaleItem.deleteMany({ where: { flashSaleId: id } });
      await tx.flashSaleItem.createMany({ data: itemRows });
    }
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.flashsale.updated',
    entityType: 'FlashSale',
    entityId: id,
    meta: {
      name: input.name ?? existing.name,
      changed: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined),
    },
  });

  const full = await db.flashSale.findUnique({
    where: { id },
    select: {
      id: true, name: true, startsAt: true, endsAt: true, isActive: true, createdAt: true,
      items: {
        select: {
          productId: true,
          salePrice: true,
          product: {
            select: { name: true, imageUrl: true, isActive: true, retailPrice: true, ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } } },
          },
        },
        orderBy: { productId: 'asc' },
      },
    },
  });
  return {
    id: full!.id,
    name: full!.name,
    startsAt: full!.startsAt,
    endsAt: full!.endsAt,
    isActive: full!.isActive,
    createdAt: full!.createdAt,
    items: full!.items.map((i) => ({
      productId: i.productId,
      salePrice: i.salePrice,
      productName: i.product.name,
      productImage: i.product.imageUrl,
      productActive: i.product.isActive,
      productPublished: i.product.ecommerceSettings?.published === true,
      regularPrice: i.product.ecommerceSettings?.onlinePriceOverride ?? i.product.retailPrice,
    })),
  };
});

export const DELETE = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id ?? '';
  const existing = await db.flashSale.findFirst({ where: { id, orgId }, select: { id: true, name: true } });
  if (!existing) throw new ApiError(404, 'FLASH_SALE_NOT_FOUND', 'That flash sale was not found.');

  await db.flashSale.delete({ where: { id } });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.flashsale.deleted',
    entityType: 'FlashSale',
    entityId: id,
    meta: { name: existing.name },
  });

  return { deleted: true, name: existing.name };
});
