// Repent Enterprise — staff users: directory + account creation.
// passwordHash is never returned. Org-wide accounts (branchId null) and the
// SUPER_ADMIN role can only be assigned by a super administrator.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit, pagination, listResponse } from '@/lib/api';
import { hashPassword } from '@/lib/auth';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

// Task 65 — optional sign-in handle, stored lowercase. Letters, digits, dots,
// underscores and hyphens only (no spaces), at least 3 characters.
const usernameSchema = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toLowerCase()) : v),
  z.string()
    .min(3, 'Username must be at least 3 characters.')
    .max(40, 'Username must be at most 40 characters.')
    .regex(/^[a-z0-9._-]+$/, 'Username can only use letters, digits, dots, underscores and hyphens.')
    .nullish(),
);

export const userCreateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120, 'Name must be at most 120 characters.'),
  email: z.string().trim().toLowerCase().email('A valid email address is required.').max(190),
  username: usernameSchema,
  phone: optStr(40),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128, 'Password must be at most 128 characters.'),
  roleId: z.string().min(1, 'A role is required.'),
  branchId: z.string().nullish(),
  // Shop (storefront) assignment: omitted/null = branch-wide; a shop id locks
  // this user's POS/dashboard/sales to that one shop.
  storefrontId: z.string().nullish(),
  isActive: z.boolean().default(true),
  // POS terminal category access: [] or omitted = all categories (default).
  posCategoryIds: z.array(z.string()).max(200).optional(),
});

export const GET = route({ permission: 'users.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp);
  const q = sp.get('q')?.trim() ?? '';
  const active = sp.get('active'); // 'true' | 'false' | absent = all

  const where: Prisma.UserWhereInput = {
    orgId,
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } : {}),
    ...(active === 'true' ? { isActive: true } : active === 'false' ? { isActive: false } : {}),
  };

  const [rows, total] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: { name: 'asc' },
      take, skip,
      select: {
        id: true, name: true, email: true, username: true, phone: true, isActive: true, isSuperAdmin: true,
        mustChangePassword: true,
        lastLoginAt: true, createdAt: true,
        role: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        storefront: { select: { id: true, name: true } },
        posCategories: { select: { id: true, name: true }, orderBy: { name: 'asc' } },
      },
    }),
    db.user.count({ where }),
  ]);

  return listResponse(
    rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      username: u.username,
      mustChangePassword: u.mustChangePassword,
      phone: u.phone,
      isActive: u.isActive,
      isSuperAdmin: u.isSuperAdmin,
      roleId: u.role?.id ?? null,
      roleName: u.role?.name ?? null,
      branchId: u.branch?.id ?? null,
      branchName: u.branch?.name ?? null,
      storefrontId: u.storefront?.id ?? null,
      storefrontName: u.storefront?.name ?? null,
      posCategoryIds: u.posCategories.map((c) => c.id),
      posCategoryNames: u.posCategories.map((c) => c.name),
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
    })),
    total, page, pageSize,
  );
});

export const POST = route({ permission: 'users.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(userCreateSchema, ctx.body);

  // Role checks.
  const role = await db.role.findUnique({ where: { id: data.roleId }, include: { _count: { select: { users: true } } } });
  if (!role) throw new ApiError(400, 'ROLE_INVALID', 'The selected role does not exist.');
  if (role.name === 'SUPER_ADMIN' && !ctx.user.isSuperAdmin) {
    throw new ApiError(403, 'FORBIDDEN', 'Only a super administrator can assign the SUPER_ADMIN role.');
  }

  // Branch checks: org-wide accounts are a super-admin-only capability.
  let branchId: string | null = null;
  if (data.branchId) {
    const branch = await db.branch.findUnique({ where: { id: data.branchId } });
    if (!branch || branch.orgId !== orgId) throw new ApiError(400, 'BRANCH_INVALID', 'The selected branch does not exist.');
    branchId = branch.id;
  } else if (!ctx.user.isSuperAdmin) {
    throw new ApiError(403, 'FORBIDDEN', 'Only a super administrator can create org-wide accounts. Select a branch for this staff member.');
  }

  const existing = await db.user.findUnique({ where: { email: data.email } });
  if (existing) throw new ApiError(409, 'EMAIL_TAKEN', 'A user with this email address already exists.');

  // Task 65 — usernames are unique org-wide (the column is global-unique on
  // purpose: sign-in handles must never be ambiguous).
  if (data.username) {
    const nameTaken = await db.user.findFirst({ where: { username: data.username } });
    if (nameTaken) throw new ApiError(409, 'USERNAME_TAKEN', `The username "${data.username}" is already taken. Choose another.`);
  }

  // POS category access: validate every id belongs to this org before connecting.
  let posCategoryIds: string[] = [];
  if (data.posCategoryIds && data.posCategoryIds.length > 0) {
    const cats = await db.category.findMany({ where: { orgId, id: { in: data.posCategoryIds } }, select: { id: true } });
    if (cats.length !== [...new Set(data.posCategoryIds)].length) {
      throw new ApiError(400, 'CATEGORY_INVALID', 'One or more selected categories do not exist.');
    }
    posCategoryIds = cats.map((c) => c.id);
  }

  // Shop (storefront) assignment: the shop must exist, be active and belong to
  // this org; the user's branch follows the shop's branch automatically.
  let storefrontId: string | null = null;
  if (data.storefrontId && data.storefrontId.trim() !== '') {
    const sf = await db.storefront.findUnique({ where: { id: data.storefrontId }, include: { branch: true } });
    if (!sf || sf.orgId !== orgId) throw new ApiError(400, 'STOREFRONT_INVALID', 'The selected shop does not exist.');
    if (!sf.isActive) throw new ApiError(400, 'STOREFRONT_INACTIVE', 'That shop is deactivated.');
    if (ctx.user.branchId && sf.branchId !== ctx.user.branchId) {
      throw new ApiError(403, 'BRANCH_FORBIDDEN', 'You can only assign staff to shops within your own branch.');
    }
    storefrontId = sf.id;
    // The shop's branch wins — a shop cashier is always branch-scoped to the shop.
    branchId = sf.branchId;
  }

  const user = await db.user.create({
    data: {
      orgId,
      name: data.name,
      email: data.email,
      username: data.username ?? null,
      phone: data.phone ?? null,
      passwordHash: hashPassword(data.password),
      // Task 65 — admin-issued credentials must be replaced by a self-chosen
      // password at first sign-in (the animated gate enforces it).
      mustChangePassword: true,
      roleId: role.id,
      branchId,
      storefrontId,
      isActive: data.isActive,
      ...(posCategoryIds.length > 0 ? { posCategories: { connect: posCategoryIds.map((id) => ({ id })) } } : {}),
    },
    select: { id: true, name: true, email: true, username: true },
  });

  await audit({
    orgId,
    branchId,
    userId: ctx.user.id,
    action: 'user.created',
    entityType: 'User',
    entityId: user.id,
    meta: { name: user.name, email: user.email, username: user.username, role: role.name, branchId, storefrontId, isActive: data.isActive, posCategoryIds },
  });

  return { id: user.id, name: user.name, email: user.email, username: user.username, role: role.name };
});
