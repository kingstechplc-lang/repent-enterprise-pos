// Repent Enterprise — merge two storefronts (shops).
// Real shops evolve: two shops may combine into one, or a shop may be folded
// into another. This moves EVERYTHING — staff assignments, stock locations,
// tills (registers) and historical sales attribution — to the target shop and
// deactivates the source. The merge refuses to run while register sessions are
// still open on the source's tills.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const POST = route({ permission: 'storefronts.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(z.object({ targetId: z.string().min(1, 'Choose the shop to merge into.') }), ctx.body);

  const [source, target] = await Promise.all([
    db.storefront.findUnique({
      where: { id: ctx.params.id },
      include: { branch: { select: { id: true, name: true } } },
    }),
    db.storefront.findUnique({
      where: { id: input.targetId },
      include: { branch: { select: { id: true, name: true } } },
    }),
  ]);
  if (!source || source.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Source shop not found.');
  if (!target || target.orgId !== orgId) throw new ApiError(400, 'TARGET_INVALID', 'The target shop does not exist.');
  if (source.id === target.id) throw new ApiError(400, 'TARGET_INVALID', 'A shop cannot be merged into itself.');
  if (!target.isActive) throw new ApiError(400, 'TARGET_INACTIVE', 'The target shop is deactivated — reactivate it first.');
  if (ctx.user.branchId && ctx.user.branchId !== source.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only merge shops within your own branch.');
  }

  const openSessions = await db.registerSession.count({
    where: { status: 'OPEN', register: { storefrontId: source.id } },
  });
  if (openSessions > 0) {
    throw new ApiError(400, 'SESSIONS_OPEN', 'Close the open register session(s) on the source shop\'s tills before merging.');
  }

  const result = await db.$transaction(async (tx) => {
    // 1) Staff move to the target shop (their branch follows the target).
    const staff = await tx.user.updateMany({
      where: { storefrontId: source.id },
      data: { storefrontId: target.id, branchId: target.branchId },
    });
    // 2) Stock locations move (and adopt the target's branch).
    const locations = await tx.stockLocation.updateMany({
      where: { storefrontId: source.id },
      data: { storefrontId: target.id, branchId: target.branchId },
    });
    // 3) Tills move with their locations.
    const registers = await tx.register.updateMany({
      where: { storefrontId: source.id },
      data: { storefrontId: target.id, branchId: target.branchId },
    });
    // 4) Historical sales are re-attributed so reporting stays continuous.
    const sales = await tx.sale.updateMany({
      where: { storefrontId: source.id },
      data: { storefrontId: target.id },
    });
    // 5) The source shop is deactivated (never hard-deleted — audit history keeps it).
    await tx.storefront.update({ where: { id: source.id }, data: { isActive: false } });

    return { staff: staff.count, locations: locations.count, registers: registers.count, sales: sales.count };
  });

  await audit({
    orgId, branchId: source.branchId, userId: ctx.user.id,
    action: 'storefront.merged', entityType: 'Storefront', entityId: source.id,
    meta: {
      source: { code: source.code, name: source.name },
      target: { code: target.code, name: target.name, branch: target.branch.name },
      moved: result,
    },
  });

  return {
    merged: source.name,
    into: target.name,
    moved: result,
  };
});
