// Repent Enterprise — pricing service: wholesale tiers, quantity breaks, promotions.
// The SERVER always resolves authoritative prices; client-displayed prices are
// re-validated at checkout. Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Resolves the wholesale unit price for a product given a customer's price list
 * and order quantity (highest applicable quantity-break minQty wins).
 */
export async function resolveWholesaleUnitPrice(
  tx: Tx,
  p: { product: { id: string; retailPrice: number; wholesalePrice: number | null }; priceListId?: string | null; qty: number }
): Promise<number> {
  let price: number | null = null;
  if (p.priceListId) {
    const rules = await tx.priceRule.findMany({
      where: { priceListId: p.priceListId, productId: p.product.id, minQty: { lte: Math.max(1, p.qty) } },
      orderBy: { minQty: 'desc' },
    });
    if (rules.length > 0) price = rules[0].unitPrice;
  }
  if (price === null || price === undefined) price = p.product.wholesalePrice ?? p.product.retailPrice;
  if (price < 0) price = 0;
  return price;
}

export interface PromotionLike {
  id: string;
  name: string;
  description?: string | null; // the Promotion model carries marketing copy (Task 57 storefront)
  type: string; // PERCENT | FIXED
  value: number; // PERCENT: basis points | FIXED: minor units
  scope: string; // ALL | CATEGORY | PRODUCT
  categoryId?: string | null;
  productId?: string | null;
  minQty: number;
  startsAt?: Date | null;
  endsAt?: Date | null;
  branchId?: string | null;
  isActive: boolean;
}

/** Returns active promotions applicable to a product right now (branch-aware). */
export async function getActivePromotions(
  tx: Tx,
  orgId: string,
  product: { id: string; categoryId?: string | null },
  opts: { branchId?: string | null } = {}
): Promise<PromotionLike[]> {
  const now = new Date();
  const promos = await tx.promotion.findMany({
    where: {
      orgId,
      isActive: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        { OR: [{ branchId: null }, ...(opts.branchId ? [{ branchId: opts.branchId }] : [])] },
      ],
    },
  });
  return promos.filter((pr) => {
    if (pr.scope === 'ALL') return true;
    if (pr.scope === 'CATEGORY') return !!pr.categoryId && pr.categoryId === product.categoryId;
    if (pr.scope === 'PRODUCT') return pr.productId === product.id;
    return false;
  });
}

/** Best promotion discount for a line (minor units), honoring minQty. */
export function bestLineDiscount(promos: PromotionLike[], qty: number, unitPrice: number): { promoId: string; name: string; discount: number } | null {
  let best: { promoId: string; name: string; discount: number } | null = null;
  for (const pr of promos) {
    if (qty < (pr.minQty ?? 1)) continue;
    let d = 0;
    if (pr.type === 'PERCENT') d = Math.round((unitPrice * qty * pr.value) / 10000);
    else if (pr.type === 'FIXED') d = pr.value * qty;
    if (d > 0 && (!best || d > best.discount)) best = { promoId: pr.id, name: pr.name, discount: Math.min(d, unitPrice * qty) };
  }
  return best;
}

/** Computes tax portion for a tax-inclusive amount. */
export function taxPortionInclusive(amount: number, rateBp: number): number {
  if (rateBp <= 0) return 0;
  return Math.round(amount - amount * 10000 / (10000 + rateBp));
}
