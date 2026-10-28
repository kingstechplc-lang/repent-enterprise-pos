// Repent Enterprise — live wholesale price resolution preview for the price-list
// editor (uses the authoritative server-side resolver). Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { resolveWholesaleUnitPrice } from '@/lib/pricing';

export const GET = route({ permission: 'wholesale.prices.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const listId = ctx.params.id;
  const productId = ctx.searchParams.get('productId') ?? '';
  const qty = Math.max(1, parseInt(ctx.searchParams.get('qty') || '1', 10) || 1);

  if (!productId) throw new ApiError(400, 'VALIDATION_ERROR', 'productId is required.');

  const list = await db.priceList.findFirst({ where: { id: listId, orgId } });
  if (!list) throw new ApiError(404, 'NOT_FOUND', 'Price list not found.');

  const product = await db.product.findFirst({
    where: { id: productId, orgId },
    include: { taxCategory: { select: { rateBp: true } } },
  });
  if (!product) throw new ApiError(400, 'PRODUCT_INVALID', 'Product not found.');

  const unitPrice = await resolveWholesaleUnitPrice(db, {
    product: { id: product.id, retailPrice: product.retailPrice, wholesalePrice: product.wholesalePrice },
    priceListId: list.id,
    qty,
  });

  // Surface which rule matched (highest minQty <= qty) for transparency.
  const matched = await db.priceRule.findFirst({
    where: { priceListId: list.id, productId: product.id, minQty: { lte: qty } },
    orderBy: { minQty: 'desc' },
  });

  return {
    priceListId: list.id,
    priceListName: list.name,
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    qty,
    unitPrice,
    lineTotal: unitPrice * qty,
    matchedRule: matched ? { id: matched.id, minQty: matched.minQty, unitPrice: matched.unitPrice } : null,
    source: matched ? 'RULE' : product.wholesalePrice !== null ? 'PRODUCT_WHOLESALE' : 'PRODUCT_RETAIL',
  };
});
