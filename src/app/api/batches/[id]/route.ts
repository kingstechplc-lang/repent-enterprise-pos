// Repent Enterprise — batch status management (quarantine / release / mark
// expired or written off) with mandatory reason + audit.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { BATCH_STATUS } from '@/lib/types';

const schema = z.object({
  status: z.enum(BATCH_STATUS),
  reason: z.string().trim().min(5, 'A reason is required (minimum 5 characters).').max(500),
});

export const PATCH = route({ permission: 'batches.manage' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const batch = await db.stockBatch.findUnique({
    where: { id: ctx.params.id },
    include: {
      product: { select: { id: true, name: true, sku: true, orgId: true } },
      location: { select: { id: true, name: true, branchId: true } },
    },
  });
  if (!batch || batch.product.orgId !== orgId) {
    throw new ApiError(404, 'NOT_FOUND', 'Batch not found.');
  }
  if (ctx.user.branchId && batch.location.branchId !== ctx.user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only manage batches at your own branch.');
  }

  const updated = await db.stockBatch.update({
    where: { id: batch.id },
    data: { status: input.status },
  });

  await audit({
    orgId,
    branchId: batch.location.branchId,
    userId,
    action: 'inventory.batch_status',
    entityType: 'StockBatch',
    entityId: batch.id,
    reason: input.reason,
    meta: {
      batchNumber: batch.batchNumber,
      productId: batch.product.id,
      product: batch.product.name,
      locationId: batch.location.id,
      from: batch.status,
      to: input.status,
    },
  });

  return {
    id: updated.id,
    batchNumber: updated.batchNumber,
    status: updated.status,
    qtyRemaining: updated.qtyRemaining,
    changed: batch.status !== input.status,
  };
});
