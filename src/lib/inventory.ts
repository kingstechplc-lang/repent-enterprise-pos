// Repent Enterprise — inventory ledger service. Every stock change flows through
// applyStockMovement inside a DB transaction. Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { ApiError } from '@/lib/api';

type Tx = Prisma.TransactionClient;

export type MovementType =
  | 'OPENING' | 'PURCHASE' | 'SALE' | 'RETURN_IN' | 'RETURN_OUT' | 'TRANSFER_OUT' | 'TRANSFER_IN'
  | 'ADJUSTMENT' | 'WRITE_OFF' | 'DAMAGE' | 'STOCKTAKE' | 'REPLENISH' | 'OUTREACH_OUT' | 'OUTREACH_IN';

export interface MovementParams {
  orgId: string;
  productId: string;
  variantId?: string | null;
  locationId: string;
  batchId?: string | null;
  type: MovementType;
  quantity: number; // signed: negative = stock out
  refType?: string;
  refId?: string;
  reason?: string;
  userId?: string | null;
  /** inbound unit cost in minor units — updates product weighted-average cost */
  unitCost?: number;
  /** allow negative balance (offline conflict policy) */
  allowNegative?: boolean;
}

/**
 * Applies a stock movement: validates balance, updates InventoryBalance,
 * updates batch remaining qty, writes immutable StockMovement ledger row with
 * balanceAfter, and maintains product weighted-average cost on inbound moves.
 */
export async function applyStockMovement(tx: Tx, p: MovementParams): Promise<number> {
  const qty = Math.round(p.quantity);
  if (qty === 0) return 0;

  const balance = await tx.inventoryBalance.findFirst({
    where: { productId: p.productId, variantId: p.variantId ?? null, locationId: p.locationId },
  });

  const current = balance?.quantity ?? 0;
  const after = current + qty;
  if (after < 0 && !p.allowNegative) {
    throw new ApiError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for this operation (available: ${current}, required: ${-qty}).`);
  }

  if (balance) {
    await tx.inventoryBalance.update({ where: { id: balance.id }, data: { quantity: after } });
  } else {
    await tx.inventoryBalance.create({
      data: {
        productId: p.productId,
        variantId: p.variantId ?? null,
        locationId: p.locationId,
        quantity: after,
      },
    });
  }

  if (p.batchId) {
    const batch = await tx.stockBatch.findUnique({ where: { id: p.batchId } });
    if (batch) {
      const bAfter = batch.qtyRemaining + qty;
      if (bAfter < 0) throw new ApiError(400, 'INSUFFICIENT_BATCH_STOCK', `Batch ${batch.batchNumber} has insufficient quantity.`);
      await tx.stockBatch.update({ where: { id: p.batchId }, data: { qtyRemaining: bAfter } });
    }
  }

  await tx.stockMovement.create({
    data: {
      productId: p.productId,
      variantId: p.variantId ?? null,
      locationId: p.locationId,
      batchId: p.batchId ?? null,
      type: p.type,
      quantity: qty,
      balanceAfter: after,
      refType: p.refType,
      refId: p.refId,
      reason: p.reason,
      userId: p.userId ?? null,
    },
  });

  // Weighted-average cost on inbound movements
  if (p.unitCost !== undefined && p.unitCost > 0 && qty > 0) {
    const product = await tx.product.findUnique({ where: { id: p.productId } });
    if (product) {
      const totals = await tx.inventoryBalance.aggregate({
        where: { productId: p.productId },
        _sum: { quantity: true },
      });
      const existingQty = (totals._sum.quantity ?? 0) - qty;
      if (existingQty > 0 && product.costPrice > 0) {
        const newCost = Math.round((existingQty * product.costPrice + qty * p.unitCost) / (existingQty + qty));
        await tx.product.update({ where: { id: p.productId }, data: { costPrice: newCost } });
      } else {
        await tx.product.update({ where: { id: p.productId }, data: { costPrice: p.unitCost } });
      }
    }
  }

  return after;
}

/**
 * FEFO batch allocation: returns batch allocations (earliest expiry first).
 * Expired batches are excluded for outbound sales (they must be written off).
 */
export async function allocateBatchesFEFO(
  tx: Tx,
  productId: string,
  locationId: string,
  qty: number,
  opts: { includeExpired?: boolean } = {}
): Promise<{ batchId: string; qty: number }[]> {
  const batches = await tx.stockBatch.findMany({
    where: {
      productId,
      locationId,
      status: 'ACTIVE',
      qtyRemaining: { gt: 0 },
      ...(opts.includeExpired ? {} : { OR: [{ expiryDate: null }, { expiryDate: { gt: new Date() } }] }),
    },
    orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
  });
  const allocations: { batchId: string; qty: number }[] = [];
  let remaining = qty;
  for (const b of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, b.qtyRemaining);
    allocations.push({ batchId: b.id, qty: take });
    remaining -= take;
  }
  if (remaining > 0) {
    // Not enough batch-tracked stock; untracked stock may cover the rest
    const balance = await tx.inventoryBalance.findFirst({ where: { productId, locationId } });
    const totalTracked = batches.reduce((s, b) => s + b.qtyRemaining, 0);
    const untracked = (balance?.quantity ?? 0) - totalTracked;
    if (untracked >= remaining) return allocations; // rest comes from untracked stock
    throw new ApiError(400, 'INSUFFICIENT_STOCK', 'Insufficient batch-tracked stock (some batches may be expired and require write-off).');
  }
  return allocations;
}

/** Total on-hand quantity for a product across the whole org. */
export async function totalOnHand(tx: Tx, productId: string): Promise<number> {
  const r = await tx.inventoryBalance.aggregate({ where: { productId }, _sum: { quantity: true } });
  return r._sum.quantity ?? 0;
}

/** Mark expired batches (expiry < now) as EXPIRED so they cannot be sold. */
export async function refreshBatchStatuses(tx: Tx): Promise<number> {
  const res = await tx.stockBatch.updateMany({
    where: { status: 'ACTIVE', expiryDate: { lt: new Date() }, qtyRemaining: { gt: 0 } },
    data: { status: 'EXPIRED' },
  });
  return res.count;
}
