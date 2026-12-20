// Repent Enterprise — sync device registry (hub side, administrator).
// Devices are created here; the device key is returned ONCE and must be copied
// into the branch laptop's environment. Revoking = deactivating or deleting.
// Developed and Powered by KINGSTECH PLC.
import crypto from 'crypto';
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, ApiError, audit } from '@/lib/api';

const createSchema = z.object({
  name: z.string().trim().min(2, 'Device name must be at least 2 characters.').max(60),
  branchId: z.string().trim().max(64).optional().nullable(),
  codeTag: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,6}$/, 'Code tag must be 2–6 letters or digits (e.g. TMA, KAS1).'),
});

export const GET = route({ permission: 'sync.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [devices, branches] = await Promise.all([
    db.syncDevice.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' } }),
    db.branch.findMany({ where: { orgId }, select: { id: true, name: true, code: true } }),
  ]);
  const branchMap = new Map(branches.map((b) => [b.id, b]));
  return {
    items: devices.map((d) => ({
      id: d.id,
      name: d.name,
      codeTag: d.codeTag,
      branchId: d.branchId,
      branchName: d.branchId ? (branchMap.get(d.branchId)?.name ?? null) : null,
      isActive: d.isActive,
      lastSeenAt: d.lastSeenAt,
      lastSeenIp: d.lastSeenIp,
      createdAt: d.createdAt,
    })),
  };
});

export const POST = route({ permission: 'sync.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  const clash = await db.syncDevice.findFirst({
    where: { OR: [{ orgId, name: input.name }, { codeTag: input.codeTag }] },
  });
  if (clash) {
    throw new ApiError(
      409,
      'SYNC_DEVICE_DUPLICATE',
      clash.codeTag === input.codeTag
        ? `Code tag ${input.codeTag} is already used by "${clash.name}". Each device needs a unique tag.`
        : `A device named "${input.name}" already exists.`
    );
  }
  if (input.branchId) {
    const branch = await db.branch.findFirst({ where: { id: input.branchId, orgId } });
    if (!branch) throw new ApiError(404, 'NOT_FOUND', 'Branch not found.');
  }

  const key = crypto.randomBytes(24).toString('hex');
  const keyHash = crypto.createHash('sha256').update(key).digest('hex');
  const device = await db.syncDevice.create({
    data: {
      orgId,
      branchId: input.branchId || null,
      name: input.name,
      codeTag: input.codeTag,
      keyHash,
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'sync.device_created',
    entityType: 'SyncDevice',
    entityId: device.id,
    meta: { name: device.name, codeTag: device.codeTag, branchId: device.branchId },
  });

  // The key is returned exactly once — only its hash is stored.
  return {
    device: { id: device.id, name: device.name, codeTag: device.codeTag, branchId: device.branchId },
    key,
  };
});
