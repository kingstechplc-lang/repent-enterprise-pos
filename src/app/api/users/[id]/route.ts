// Repent Enterprise — staff account updates: profile, role, branch, status and
// password resets. You cannot deactivate yourself; org-wide accounts and the
// SUPER_ADMIN role remain super-admin-only. Passwords are scrypt-hashed and
// never logged.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { hashPassword } from '@/lib/auth';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

// Task 65 — optional sign-in handle (see the create route for the shape).
const usernameSchema = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toLowerCase()) : v),
  z.string()
    .min(3, 'Username must be at least 3 characters.')
    .max(40, 'Username must be at most 40 characters.')
    .regex(/^[a-z0-9._-]+$/, 'Username can only use letters, digits, dots, underscores and hyphens.')
    .nullish(),
);

const patchSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120).optional(),
  username: usernameSchema.optional(),
  phone: optStr(40).optional(),
  roleId: z.string().optional(),
  branchId: z.string().nullish(),
  // Shop (storefront) assignment: null/'' clears it (branch-wide); a shop id
  // locks this user's POS/dashboard/sales to that one shop.
  storefrontId: z.string().nullish(),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(128).optional(),
  // POS terminal category access: [] = all categories (clears restrictions).
  posCategoryIds: z.array(z.string()).max(200).optional(),
});

export const PATCH = route({ permission: 'users.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const target = await db.user.findUnique({ where: { id }, include: { role: { select: { id: true, name: true } }, branch: { select: { id: true, name: true } }, storefront: { select: { id: true, name: true, branchId: true } }, posCategories: { select: { id: true, name: true } } } });
  if (!target || target.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'User not found.');

  const data = validate(patchSchema, ctx.body);

  // Self-protection: you cannot deactivate yourself.
  if (data.isActive === false && id === ctx.user.id) {
    throw new ApiError(400, 'SELF_LOCKOUT', 'You cannot deactivate your own account.');
  }
  // Non-superadmins may not edit org-wide accounts.
  if (!ctx.user.isSuperAdmin && target.branchId === null) {
    throw new ApiError(403, 'FORBIDDEN', 'Only a super administrator can edit org-wide accounts.');
  }

  let roleId = target.roleId;
  let newRoleName = target.role?.name ?? null;
  if (data.roleId && data.roleId !== target.roleId) {
    const role = await db.role.findUnique({ where: { id: data.roleId } });
    if (!role) throw new ApiError(400, 'ROLE_INVALID', 'The selected role does not exist.');
    if (role.name === 'SUPER_ADMIN' && !ctx.user.isSuperAdmin) {
      throw new ApiError(403, 'FORBIDDEN', 'Only a super administrator can assign the SUPER_ADMIN role.');
    }
    roleId = role.id;
    newRoleName = role.name;
  }

  let branchId = target.branchId;
  if (data.branchId !== undefined) {
    if (data.branchId === null || data.branchId === '') {
      if (!ctx.user.isSuperAdmin) {
        throw new ApiError(403, 'FORBIDDEN', 'Only a super administrator can make an account org-wide. Select a branch instead.');
      }
      branchId = null;
    } else {
      const branch = await db.branch.findUnique({ where: { id: data.branchId } });
      if (!branch || branch.orgId !== orgId) throw new ApiError(400, 'BRANCH_INVALID', 'The selected branch does not exist.');
      branchId = branch.id;
    }
  }

  // Shop (storefront) assignment: null/'' clears; an id must exist, be active and
  // be consistent with the user's branch (a shop cashier's branch always follows
  // their shop so branch-level security stays coherent).
  let storefrontId: string | null = target.storefrontId;
  let storefrontChanged = false;
  if (data.storefrontId !== undefined) {
    const raw = data.storefrontId?.trim() || null;
    if (raw === null) {
      storefrontId = null;
    } else {
      const sf = await db.storefront.findUnique({ where: { id: raw }, include: { branch: { select: { id: true, name: true } } } });
      if (!sf || sf.orgId !== orgId) throw new ApiError(400, 'STOREFRONT_INVALID', 'The selected shop does not exist.');
      if (!sf.isActive) throw new ApiError(400, 'STOREFRONT_INACTIVE', 'That shop is deactivated.');
      if (ctx.user.branchId && sf.branchId !== ctx.user.branchId) {
        throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only assign staff to shops within your own branch.');
      }
      storefrontId = sf.id;
      // The shop's branch wins: keeps branch + shop scopes consistent.
      if (branchId !== sf.branchId) {
        if (!ctx.user.isSuperAdmin && branchId !== null && branchId !== sf.branchId) {
          throw new ApiError(400, 'BRANCH_MISMATCH', `This staff member's branch must match the shop's branch (${sf.branch.name}).`);
        }
        branchId = sf.branchId;
      }
    }
    storefrontChanged = storefrontId !== target.storefrontId;
  }

  // POS category access: validate + compute the new set (empty = all categories).
  let posCategoryIds: string[] | null = null;
  if (data.posCategoryIds !== undefined) {
    if (data.posCategoryIds.length > 0) {
      const cats = await db.category.findMany({ where: { orgId, id: { in: data.posCategoryIds } }, select: { id: true } });
      if (cats.length !== [...new Set(data.posCategoryIds)].length) {
        throw new ApiError(400, 'CATEGORY_INVALID', 'One or more selected categories do not exist.');
      }
      posCategoryIds = cats.map((c) => c.id);
    } else {
      posCategoryIds = [];
    }
  }

  const changed: string[] = [];
  if (data.name !== undefined && data.name !== target.name) changed.push('name');
  if (data.username !== undefined && (data.username ?? null) !== target.username) changed.push('username');
  if (data.phone !== undefined && (data.phone ?? null) !== target.phone) changed.push('phone');
  if (roleId !== target.roleId) changed.push('role');
  if (branchId !== target.branchId) changed.push('branch');
  if (storefrontChanged) changed.push('storefront');
  if (data.isActive !== undefined && data.isActive !== target.isActive) changed.push('isActive');
  const posAccessChanged = posCategoryIds !== null && (
    posCategoryIds.length !== target.posCategories.length
    || posCategoryIds.some((id) => !target.posCategories.some((c) => c.id === id))
  );
  if (posAccessChanged) changed.push('posCategories');
  const passwordReset = !!data.newPassword;

  // Task 65 — a username change must stay unique (org-wide).
  if (data.username !== undefined && (data.username ?? null) !== target.username) {
    if (data.username) {
      const nameTaken = await db.user.findFirst({ where: { username: data.username, id: { not: id } } });
      if (nameTaken) throw new ApiError(409, 'USERNAME_TAKEN', `The username "${data.username}" is already taken. Choose another.`);
    }
  }

  await db.user.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.username !== undefined ? { username: data.username ?? null } : {}),
      ...(data.phone !== undefined ? { phone: data.phone ?? null } : {}),
      ...(roleId !== target.roleId ? { roleId } : {}),
      ...(branchId !== target.branchId ? { branchId } : {}),
      ...(data.storefrontId !== undefined ? { storefrontId } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      // Task 65 — an admin-issued password must be replaced by a self-chosen
      // one at next sign-in (the animated gate).
      ...(data.newPassword ? { passwordHash: hashPassword(data.newPassword), mustChangePassword: true } : {}),
      ...(posCategoryIds !== null ? { posCategories: { set: posCategoryIds.map((id) => ({ id })) } } : {}),
    },
  });

  // Revoke the target's sessions on password reset or deactivation so the
  // change takes effect immediately on every device.
  if (passwordReset || data.isActive === false) {
    await db.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  await audit({
    orgId,
    branchId,
    userId: ctx.user.id,
    action: 'user.updated',
    entityType: 'User',
    entityId: id,
    meta: {
      name: data.name ?? target.name,
      email: target.email,
      username: data.username !== undefined ? (data.username ?? null) : target.username,
      changed,
      ...(changed.includes('role') ? { role: { from: target.role?.name ?? null, to: newRoleName } } : {}),
      ...(changed.includes('branch') ? { branchFrom: target.branch?.name ?? 'Org-wide', branchTo: branchId ? (await db.branch.findUnique({ where: { id: branchId }, select: { name: true } }))?.name ?? branchId : 'Org-wide' } : {}),
      ...(changed.includes('storefront') ? { storefront: { from: target.storefront?.name ?? 'Branch-wide', to: storefrontId ? (await db.storefront.findUnique({ where: { id: storefrontId }, select: { name: true } }))?.name ?? storefrontId : 'Branch-wide' } } : {}),
      ...(changed.includes('isActive') ? { isActive: { from: target.isActive, to: data.isActive } } : {}),
      ...(changed.includes('posCategories') ? { posCategoryAccess: { from: target.posCategories.map((c) => c.name), to: posCategoryIds?.length ? (await db.category.findMany({ where: { id: { in: posCategoryIds } }, select: { name: true }, orderBy: { name: 'asc' } })).map((c) => c.name) : 'ALL' } } : {}),
    },
  });

  if (passwordReset) {
    await audit({
      orgId,
      branchId,
      userId: ctx.user.id,
      action: 'user.password_reset',
      entityType: 'User',
      entityId: id,
      meta: { email: target.email, by: ctx.user.email },
    });
  }

  return { id, changed, passwordReset };
});
