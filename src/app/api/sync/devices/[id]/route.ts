// Repent Enterprise — sync device management (rename / activate / revoke).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';

const patchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'sync.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const device = await db.syncDevice.findFirst({ where: { id: ctx.params.id, orgId } });
  if (!device) throw new ApiError(404, 'NOT_FOUND', 'Device not found.');

  const input = validate(patchSchema, ctx.body);
  if (input.name && input.name !== device.name) {
    const clash = await db.syncDevice.findFirst({ where: { orgId, name: input.name } });
    if (clash) throw new ApiError(409, 'SYNC_DEVICE_DUPLICATE', `A device named "${input.name}" already exists.`);
  }

  const updated = await db.syncDevice.update({
    where: { id: device.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'sync.device_updated',
    entityType: 'SyncDevice',
    entityId: device.id,
    meta: { name: updated.name, isActive: updated.isActive },
  });

  return { id: updated.id, name: updated.name, isActive: updated.isActive };
});

export const DELETE = route({ permission: 'sync.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const device = await db.syncDevice.findFirst({ where: { id: ctx.params.id, orgId } });
  if (!device) throw new ApiError(404, 'NOT_FOUND', 'Device not found.');

  await db.syncDevice.delete({ where: { id: device.id } });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'sync.device_revoked',
    entityType: 'SyncDevice',
    entityId: device.id,
    reason: 'Device deleted — its credentials stop working immediately.',
  });

  return { ok: true };
});
