// Repent Enterprise — branch detail: edit details, activate/deactivate.
// Deactivation is guarded: a branch with stock on hand in any of its locations,
// or with an open register session, cannot be deactivated (409 with guidance).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const patchSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120).optional(),
  address: optStr(300).optional(),
  phone: optStr(40).optional(),
  email: optStr(120).optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'branches.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const branch = await db.branch.findUnique({ where: { id }, include: { stockLocations: { select: { id: true } } } });
  if (!branch || branch.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Branch not found.');

  const data = validate(patchSchema, ctx.body);

  // Deactivation guards.
  if (data.isActive === false && branch.isActive) {
    const locationIds = branch.stockLocations.map((l) => l.id);
    const [stockRows, openSessions] = await Promise.all([
      locationIds.length
        ? db.inventoryBalance.findMany({ where: { locationId: { in: locationIds }, quantity: { not: 0 } }, include: { product: { select: { name: true, sku: true } }, location: { select: { name: true } } }, take: 5 })
        : Promise.resolve([]),
      db.registerSession.count({ where: { status: 'OPEN', register: { branchId: id } } }),
    ]);
    if (stockRows.length > 0) {
      const totalOnHand = await db.inventoryBalance.aggregate({
        where: { locationId: { in: locationIds }, quantity: { gt: 0 } },
        _sum: { quantity: true },
      });
      const example = stockRows.slice(0, 3).map((r) => `${r.product.name} (${r.product.sku}) — ${r.quantity} at ${r.location.name}`).join('; ');
      throw new ApiError(
        409,
        'STOCK_ON_HAND',
        `Cannot deactivate "${branch.name}" while it holds stock (${totalOnHand._sum.quantity ?? 0} units remain — e.g. ${example}). Transfer or write off the stock first.`,
      );
    }
    if (openSessions > 0) {
      throw new ApiError(409, 'SESSION_OPEN', `Cannot deactivate "${branch.name}" while ${openSessions} register session${openSessions === 1 ? ' is' : 's are'} still open. Close the register session(s) first.`);
    }
  }

  const changed: string[] = [];
  if (data.name !== undefined && data.name !== branch.name) changed.push('name');
  if (data.address !== undefined && (data.address ?? null) !== branch.address) changed.push('address');
  if (data.phone !== undefined && (data.phone ?? null) !== branch.phone) changed.push('phone');
  if (data.email !== undefined && (data.email ?? null) !== branch.email) changed.push('email');
  if (data.isActive !== undefined && data.isActive !== branch.isActive) changed.push('isActive');

  const updated = await db.branch.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.address !== undefined ? { address: data.address ?? null } : {}),
      ...(data.phone !== undefined ? { phone: data.phone ?? null } : {}),
      ...(data.email !== undefined ? { email: data.email ?? null } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
  });

  await audit({
    orgId,
    branchId: id,
    userId: ctx.user.id,
    action: 'branch.updated',
    entityType: 'Branch',
    entityId: id,
    meta: {
      code: updated.code,
      name: updated.name,
      changed,
      ...(changed.includes('isActive') ? { isActive: { from: branch.isActive, to: updated.isActive } } : {}),
    },
  });

  return { id: updated.id, code: updated.code, name: updated.name, isActive: updated.isActive, changed };
});
