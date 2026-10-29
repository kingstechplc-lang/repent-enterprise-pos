// Repent Enterprise — open a register session (float) / list branch registers.
import { z } from 'zod';
import { route, validate, ApiError, audit, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';

export const POST = route({ permission: 'registers.manage' }, async (ctx) => {
  const input = validate(z.object({ registerId: z.string(), openingFloat: z.number().int().min(0).default(0) }), ctx.body);
  const register = await db.register.findUnique({ where: { id: input.registerId }, include: { branch: true } });
  if (!register || !register.isActive) throw new ApiError(404, 'NOT_FOUND', 'Register not found or inactive.');
  if (ctx.user.branchId && register.branchId !== ctx.user.branchId) {
    throw new ApiError(403, 'BRANCH_FORBIDDEN', 'This register belongs to another branch.');
  }
  // Shop-bound staff may only open their OWN shop's tills (or a branch-shared
  // till when their shop has none configured) — never another shop's till.
  if (ctx.user.storefrontId && register.storefrontId && register.storefrontId !== ctx.user.storefrontId) {
    throw new ApiError(403, 'STOREFRONT_FORBIDDEN', 'This till belongs to another shop.');
  }
  const existing = await db.registerSession.findFirst({ where: { userId: ctx.user.id, status: 'OPEN' } });
  if (existing) throw new ApiError(400, 'SESSION_EXISTS', 'You already have an open register session. Close it first.');
  const session = await db.registerSession.create({
    data: { registerId: register.id, userId: ctx.user.id, openingFloat: input.openingFloat, status: 'OPEN' },
  });
  await audit({
    orgId: ctx.user.orgId, branchId: register.branchId, userId: ctx.user.id,
    action: 'register.opened', entityType: 'RegisterSession', entityId: session.id,
    meta: { register: register.name, openingFloat: input.openingFloat },
  });
  return {
    id: session.id, registerId: register.id, registerName: register.name,
    branchId: register.branchId, branchName: register.branch.name, openingFloat: session.openingFloat,
  };
});

export const GET = route({ permission: 'registers.manage' }, async (ctx) => {
  const branchId = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  const registers = await db.register.findMany({
    where: { isActive: true, ...(branchId ? { branchId } : {}) },
    include: { branch: { select: { name: true } }, sessions: { where: { status: 'OPEN' }, include: { user: { select: { name: true } } } } },
    orderBy: { name: 'asc' },
  });
  return { items: registers };
});
