// Repent Enterprise — admin FLASH SALES API (Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// GET  (ecommerce.catalog.view)   — every sale of this org (live, scheduled,
//       ended, paused) with its items + per-product context for the manager.
// POST (ecommerce.catalog.manage) — create a sale window with its items.
//
// MONEY CONTRACT: item sale prices are integer pesewas and must be a REAL
// discount — strictly below the product's current effective regular price
// (onlinePriceOverride ?? retailPrice) and the product must be published +
// active on the shop. The storefront projection re-guards both rules on every
// read, so later price/publish changes can never render a fake discount.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';

const MAX_SALE_PESEWAS = 1_000_000_000;

const itemInSchema = z.object({
  productId: z.string().min(1, 'A product is required.'),
  salePrice: z.coerce.number().int().min(1, 'The sale price must be greater than zero.').max(MAX_SALE_PESEWAS),
});

// NOTE: schema constants stay module-local — Next.js route files may only
// export HTTP handlers and route config.
const saleSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the sale a name (2–120 characters).').max(120),
    startsAt: z.string().trim().min(4).max(40),
    endsAt: z.string().trim().min(4).max(40),
    active: z.boolean().default(true),
    items: z.array(itemInSchema).min(1, 'A flash sale needs at least one product.').max(100, 'A flash sale can cover at most 100 products.'),
  })
  .superRefine((v, ctx) => {
    const start = new Date(v.startsAt);
    const end = new Date(v.endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      ctx.addIssue({ code: 'custom', message: 'The sale window dates are not valid.' });
    } else if (start >= end) {
      ctx.addIssue({ code: 'custom', message: 'The sale must start before it ends.' });
    }
    const seen = new Set<string>();
    for (const it of v.items) {
      if (seen.has(it.productId)) {
        ctx.addIssue({ code: 'custom', message: 'Each product may appear once in a sale — pick one price for it.' });
        break;
      }
      seen.add(it.productId);
    }
  });

function parseDate(raw: string): Date {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, 'VALIDATION_ERROR', 'The sale window dates are not valid.');
  return d;
}

/** Shared item validation: products exist in this org, are published + active,
 *  and each sale price is a REAL discount below the current regular price.
 *  Returns rows ready for createMany. */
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
      throw new ApiError(
        400,
        'NOT_A_DISCOUNT',
        `"${p.name}" — the sale price must be below its regular price.`
      );
    }
    rows.push({ flashSaleId, orgId, productId: item.productId, salePrice: item.salePrice });
  }
  return rows;
}

const ITEM_SELECT = {
  productId: true,
  salePrice: true,
  product: {
    select: {
      name: true,
      imageUrl: true,
      isActive: true,
      retailPrice: true,
      ecommerceSettings: { select: { published: true, slug: true, onlinePriceOverride: true } },
    },
  },
};

function serialize(sale: {
  id: string;
  name: string;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
  createdAt: Date;
  items: {
    productId: string;
    salePrice: number;
    product: {
      name: string;
      imageUrl: string | null;
      isActive: boolean;
      retailPrice: number;
      ecommerceSettings: { published: boolean; slug: string | null; onlinePriceOverride: number | null } | null;
    };
  }[];
}) {
  return {
    id: sale.id,
    name: sale.name,
    startsAt: sale.startsAt,
    endsAt: sale.endsAt,
    isActive: sale.isActive,
    createdAt: sale.createdAt,
    items: sale.items.map((i) => ({
      productId: i.productId,
      salePrice: i.salePrice,
      productName: i.product.name,
      productImage: i.product.imageUrl,
      productActive: i.product.isActive,
      productPublished: i.product.ecommerceSettings?.published === true,
      regularPrice: i.product.ecommerceSettings?.onlinePriceOverride ?? i.product.retailPrice,
    })),
  };
}

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sales = await db.flashSale.findMany({
    where: { orgId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      startsAt: true,
      endsAt: true,
      isActive: true,
      createdAt: true,
      items: { select: ITEM_SELECT, orderBy: { productId: 'asc' } },
    },
  });
  return { items: sales.map(serialize) };
});

export const POST = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(saleSchema, ctx.body);
  const startsAt = parseDate(data.startsAt);
  const endsAt = parseDate(data.endsAt);

  const sale = await db.$transaction(async (tx) => {
    const created = await tx.flashSale.create({
      data: { orgId, name: data.name, startsAt, endsAt, isActive: data.active },
      select: { id: true },
    });
    const itemRows = await validateItems(orgId, data.items, created.id);
    await tx.flashSaleItem.createMany({ data: itemRows });
    return created;
  });

  const full = await db.flashSale.findUnique({
    where: { id: sale.id },
    select: {
      id: true, name: true, startsAt: true, endsAt: true, isActive: true, createdAt: true,
      items: { select: ITEM_SELECT, orderBy: { productId: 'asc' } },
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.flashsale.created',
    entityType: 'FlashSale',
    entityId: sale.id,
    meta: {
      name: data.name,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      active: data.active,
      itemCount: data.items.length,
    },
  });

  return serialize(full!);
});
