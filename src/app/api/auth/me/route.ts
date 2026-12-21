// Current user context: profile, permissions, org, accessible branches and
// shops (storefronts). Shop-bound users receive their own shop and nothing else.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({}, async (ctx) => {
  const user = await db.user.findUnique({
    where: { id: ctx.user.id },
    include: { role: true, storefront: { select: { id: true, name: true, code: true, branchId: true } } },
  });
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

  // Shops visible to this user:
  //  - shop-bound: exactly their own shop
  //  - branch-restricted: the shops of their branch
  //  - org-wide: every active shop (super admins monitor them all)
  const storefronts = user.storefrontId
    ? await db.storefront.findMany({
        where: { id: user.storefrontId },
        select: { id: true, name: true, code: true, branchId: true },
        orderBy: { name: 'asc' },
      })
    : await db.storefront.findMany({
        where: {
          orgId: user.orgId ?? undefined,
          isActive: true,
          ...(user.branchId ? { branchId: user.branchId } : {}),
        },
        select: { id: true, name: true, code: true, branchId: true },
        orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }],
      });
  const branchMap = Object.fromEntries(branches.map((b) => [b.id, b.name]));

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username, // Task 65 — the staff member's sign-in handle (null = email-only)
      mustChangePassword: user.mustChangePassword, // Task 65 — drives the mandatory change-password gate
      isSuperAdmin: user.isSuperAdmin,
      role: user.role?.name ?? null,
      permissions: ctx.user.permissions,
      branchId: user.branchId,
      storefrontId: user.storefrontId,
      storefrontName: user.storefront?.name ?? null,
    },
    org: org ? { id: org.id, name: org.name, currency: org.currency, currencySymbol: org.currencySymbol, taxInclusive: org.taxInclusive, receiptFooter: org.receiptFooter } : null,
    branches,
    storefronts: storefronts.map((sf) => ({ ...sf, branchName: branchMap[sf.branchId] ?? sf.code })),
    activeRegisterSession: openSession ? { id: openSession.id, registerId: openSession.registerId, registerName: openSession.register.name, branchId: openSession.register.branchId, branchName: openSession.register.branch.name, openingFloat: openSession.openingFloat } : null,
  };
});
