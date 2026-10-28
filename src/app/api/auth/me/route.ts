// Current user context: profile, permissions, org, accessible branches.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({}, async (ctx) => {
  const user = await db.user.findUnique({ where: { id: ctx.user.id }, include: { role: true } });
  if (!user) return null;
  const branches = await db.branch.findMany({
    where: { orgId: user.orgId ?? undefined, isActive: true, ...(user.branchId ? { id: user.branchId } : {}) },
    orderBy: { name: 'asc' },
  });
  const org = user.orgId ? await db.organization.findUnique({ where: { id: user.orgId } }) : null;
  const openSession = await db.registerSession.findFirst({
    where: { userId: user.id, status: 'OPEN' },
    include: { register: { include: { branch: true } } },
  });
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      isSuperAdmin: user.isSuperAdmin,
      role: user.role?.name ?? null,
      permissions: ctx.user.permissions,
      branchId: user.branchId,
    },
    org: org ? { id: org.id, name: org.name, currency: org.currency, currencySymbol: org.currencySymbol, taxInclusive: org.taxInclusive, receiptFooter: org.receiptFooter } : null,
    branches,
    activeRegisterSession: openSession ? { id: openSession.id, registerId: openSession.registerId, registerName: openSession.register.name, branchId: openSession.register.branchId, branchName: openSession.register.branch.name, openingFloat: openSession.openingFloat } : null,
  };
});
