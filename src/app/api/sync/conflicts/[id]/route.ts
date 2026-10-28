// Repent Enterprise — resolve a sync conflict: record the resolution note, who
// resolved it and when. The queued offline sale is NOT auto-retried — the note
// documents how the discrepancy was handled (e.g. stock corrected, sale re-keyed).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const patchSchema = z.object({
  resolution: z.string().trim().min(5, 'Describe how this conflict was resolved (at least 5 characters).').max(1000, 'Resolution note must be at most 1000 characters.'),
});

export const PATCH = route({ permission: 'sync.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const conflict = await db.syncConflict.findUnique({ where: { id } });
  if (!conflict || conflict.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Sync conflict not found.');
  if (conflict.status === 'RESOLVED') {
    throw new ApiError(409, 'ALREADY_RESOLVED', 'This conflict has already been resolved.');
  }

  const data = validate(patchSchema, ctx.body);

  const updated = await db.syncConflict.update({
    where: { id },
    data: {
      status: 'RESOLVED',
      resolvedBy: ctx.user.id,
      resolvedAt: new Date(),
      resolution: data.resolution,
    },
  });

  await audit({
    orgId,
    branchId: updated.branchId,
    userId: ctx.user.id,
    action: 'sync.conflict_resolved',
    entityType: 'SyncConflict',
    entityId: id,
    meta: { clientRef: updated.clientRef, reason: updated.reason, resolution: data.resolution },
  });

  return { id: updated.id, status: updated.status, resolvedAt: updated.resolvedAt };
});
