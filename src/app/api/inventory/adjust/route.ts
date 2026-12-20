// Repent Enterprise — manual stock adjustment. Runs in ONE transaction through
// applyStockMovement (never touches InventoryBalance directly); reason + audit
// are mandatory. Developed and Powered by KINGSTECH PLC.
import { after } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { nextCode } from '@/lib/numbering';
import { applyStockMovement } from '@/lib/inventory';
import { checkStockAlerts } from '@/lib/notifications';

const schema = z.object({
  productId: z.string().min(1, 'Product is required.'),
  locationId: z.string().min(1, 'Stock location is required.'),
  batchId: z.string().min(1).nullish(),
  mode: z.enum(['SET', 'DELTA']),
  value: z.number().int(),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters.').max(500),
});

export const POST = route({ permission: 'inventory.adjust' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  if (input.mode === 'SET' && input.value < 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'SET value cannot be negative.');
  }
  if (input.mode === 'DELTA' && input.value === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'DELTA value cannot be zero.');
  }

  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const result = await db.$transaction(async (tx) => {
    const product = await tx.product.findFirst({ where: { id: input.productId, orgId } });
    if (!product) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');

    const location = await tx.stockLocation.findUnique({ where: { id: input.locationId } });
    if (!location || location.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Stock location not found.');
    if (ctx.user.branchId && location.branchId !== ctx.user.branchId) {
      throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only adjust stock at your own branch.');
    }

    if (input.batchId) {
      const batch = await tx.stockBatch.findUnique({ where: { id: input.batchId } });
      if (!batch || batch.productId !== product.id || batch.locationId !== location.id) {
        throw new ApiError(400, 'BATCH_MISMATCH', 'Batch does not belong to this product and location.');
      }
    }

    const balance = await tx.inventoryBalance.findFirst({
      where: { productId: product.id, variantId: null, locationId: location.id },
    });
    const current = balance?.quantity ?? 0;
    const delta = input.mode === 'SET' ? input.value - current : input.value;

    if (delta === 0) {
      return { adjusted: false, delta: 0, balanceAfter: current, code: null, movementId: null, branchId: location.branchId };
    }

    const code = await nextCode(tx, orgId, 'ADJUSTMENT', 'ADJ');
    const after = await applyStockMovement(tx, {
      orgId,
      productId: product.id,
      variantId: null,
      locationId: location.id,
      batchId: input.batchId ?? null,
      type: 'ADJUSTMENT',
      quantity: delta,
      refType: 'Adjustment',
      refId: code,
      reason: input.reason,
      userId,
      // SET mode lands on a non-negative count by definition; only it may pass
      // through when the delta would otherwise look negative.
      allowNegative: input.mode === 'SET',
    });
    const movement = await tx.stockMovement.findFirst({
      where: { refType: 'Adjustment', refId: code, productId: product.id, locationId: location.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    return {
      adjusted: true,
      delta,
      balanceAfter: after,
      code,
      movementId: movement?.id ?? null,
      branchId: location.branchId,
    };
  });

  if (result.adjusted) {
    await audit({
      orgId,
      branchId: result.branchId,
      userId,
      action: 'inventory.adjusted',
      entityType: 'StockMovement',
      entityId: result.movementId ?? result.code ?? undefined,
      reason: input.reason,
      meta: {
        code: result.code, productId: input.productId, locationId: input.locationId,
        batchId: input.batchId ?? null, mode: input.mode, value: input.value,
        delta: result.delta, balanceAfter: result.balanceAfter,
      },
    });

    // Post-response: dispatch low/out-of-stock alerts for the touched product
    // through the admin-configured methods via after() — the API response is
    // never delayed by notification dispatch (checkStockAlerts never throws).
    after(() => checkStockAlerts(orgId, [input.productId]));
  }

  return {
    adjusted: result.adjusted,
    code: result.code,
    delta: result.delta,
    balanceAfter: result.balanceAfter,
  };
});
