// Repent Enterprise — stock write-off / damage. Atomic: FEFO batch deduction
// (expired batches included), stock movement rows, balanced journal
// (Dr 5100 Inventory Write-offs / Cr 1100 Inventory) and audit.
// Developed and Powered by KINGSTECH PLC.
import { after } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement, allocateBatchesFEFO, type MovementType } from '@/lib/inventory';
import { checkStockAlerts } from '@/lib/notifications';
import { postJournal } from '@/lib/accounting';
import { ACC } from '@/lib/types';

const schema = z.object({
  productId: z.string().min(1, 'Product is required.'),
  locationId: z.string().min(1, 'Stock location is required.'),
  batchId: z.string().min(1).nullish(),
  quantity: z.number().int().positive('Quantity must be greater than zero.').max(1_000_000),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters.').max(500),
  damaged: z.boolean().default(false),
});

export const POST = route({ permission: 'inventory.adjust' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const result = await db.$transaction(async (tx) => {
    const product = await tx.product.findFirst({ where: { id: input.productId, orgId } });
    if (!product) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');

    const location = await tx.stockLocation.findUnique({ where: { id: input.locationId } });
    if (!location || location.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Stock location not found.');
    if (ctx.user.branchId && location.branchId !== ctx.user.branchId) {
      throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only write off stock at your own branch.');
    }

    const type: MovementType = input.damaged ? 'DAMAGE' : 'WRITE_OFF';
    const code = await nextCode(tx, orgId, 'WRITE_OFF', 'WOF');
    const base = {
      orgId,
      productId: product.id,
      variantId: null,
      locationId: location.id,
      type,
      refType: 'WriteOff',
      refId: code,
      reason: input.reason,
      userId,
    };

    let balanceAfter: number | null = null;
    const batchIds: string[] = [];

    if (input.batchId) {
      // Explicit batch: must belong to this product + location.
      const batch = await tx.stockBatch.findUnique({ where: { id: input.batchId } });
      if (!batch || batch.productId !== product.id || batch.locationId !== location.id) {
        throw new ApiError(400, 'BATCH_MISMATCH', 'Batch does not belong to this product and location.');
      }
      balanceAfter = await applyStockMovement(tx, { ...base, batchId: input.batchId, quantity: -input.quantity });
      batchIds.push(input.batchId);
    } else if (product.trackBatches) {
      // FEFO across ACTIVE batches, expired included (earliest expiry first).
      const allocations = await allocateBatchesFEFO(tx, product.id, location.id, input.quantity, { includeExpired: true });
      let allocated = 0;
      for (const a of allocations) {
        if (a.qty <= 0) continue;
        balanceAfter = await applyStockMovement(tx, { ...base, batchId: a.batchId, quantity: -a.qty });
        batchIds.push(a.batchId);
        allocated += a.qty;
      }
      // Remainder may come from untracked stock (allocateBatchesFEFO allows it).
      const remainder = input.quantity - allocated;
      if (remainder > 0) {
        balanceAfter = await applyStockMovement(tx, { ...base, quantity: -remainder });
      }
    } else {
      balanceAfter = await applyStockMovement(tx, { ...base, quantity: -input.quantity });
    }

    // Double entry: Dr 5100 Inventory Write-offs, Cr 1100 Inventory (at cost).
    const cost = product.costPrice * input.quantity;
    const journalId = cost > 0
      ? await postJournal(tx, {
          orgId,
          memo: `Inventory write-off ${code} — ${product.name}`,
          refType: 'WriteOff',
          refId: code,
          createdBy: userId,
          lines: [
            { accountCode: ACC.WRITE_OFF, debit: cost, memo: `Write-off ${code} (${input.quantity} × ${product.sku})` },
            { accountCode: ACC.INVENTORY, credit: cost, memo: `Stock out ${code}` },
          ],
        })
      : '';

    return {
      code,
      quantity: input.quantity,
      cost,
      balanceAfter,
      batchIds,
      journalId,
      damaged: input.damaged,
      branchId: location.branchId,
      productName: product.name,
      locationName: location.name,
    };
  }, { timeout: 30000 });

  await audit({
    orgId,
    branchId: result.branchId,
    userId,
    action: 'inventory.write_off',
    entityType: 'StockMovement',
    entityId: result.code,
    reason: input.reason,
    meta: {
      code: result.code, productId: input.productId, locationId: input.locationId,
      quantity: result.quantity, cost: result.cost, damaged: result.damaged,
      batchIds: result.batchIds, journalId: result.journalId || undefined,
    },
  });

  // Post-response: dispatch low/out-of-stock alerts for the written-off
  // product through the admin-configured methods via after() — the API
  // response is never delayed by notification dispatch (never throws).
  after(() => checkStockAlerts(orgId, [input.productId]));

  return {
    code: result.code,
    quantity: result.quantity,
    cost: result.cost,
    balanceAfter: result.balanceAfter,
    batchIds: result.batchIds,
    journalPosted: !!result.journalId,
  };
});
