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

export const userCreateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120, 'Name must be at most 120 characters.'),
  email: z.string().trim().toLowerCase().email('A valid email address is required.').max(190),
  phone: optStr(40),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128, 'Password must be at most 128 characters.'),
  roleId: z.string().min(1, 'A role is required.'),
  branchId: z.string().nullish(),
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
        id: true, name: true, email: true, phone: true, isActive: true, isSuperAdmin: true,
        lastLoginAt: true, createdAt: true,
        role: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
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
      phone: u.phone,
      isActive: u.isActive,
      isSuperAdmin: u.isSuperAdmin,
      roleId: u.role?.id ?? null,
      roleName: u.role?.name ?? null,
      branchId: u.branch?.id ?? null,
      branchName: u.branch?.name ?? null,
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

  // POS category access: validate every id belongs to this org before connecting.
  let posCategoryIds: string[] = [];
  if (data.posCategoryIds && data.posCategoryIds.length > 0) {
    const cats = await db.category.findMany({ where: { orgId, id: { in: data.posCategoryIds } }, select: { id: true } });
    if (cats.length !== [...new Set(data.posCategoryIds)].length) {
      throw new ApiError(400, 'CATEGORY_INVALID', 'One or more selected categories do not exist.');
    }
    posCategoryIds = cats.map((c) => c.id);
  }

  const user = await db.user.create({
    data: {
      orgId,
      name: data.name,
      email: data.email,
      phone: data.phone ?? null,
      passwordHash: hashPassword(data.password),
      roleId: role.id,
      branchId,
      isActive: data.isActive,
      ...(posCategoryIds.length > 0 ? { posCategories: { connect: posCategoryIds.map((id) => ({ id })) } } : {}),
    },
    select: { id: true, name: true, email: true },
  });

  await audit({
    orgId,
    branchId,
    userId: ctx.user.id,
    action: 'user.created',
    entityType: 'User',
    entityId: user.id,
    meta: { name: user.name, email: user.email, role: role.name, branchId, isActive: data.isActive, posCategoryIds },
  });

  return { id: user.id, name: user.name, email: user.email, role: role.name };
});
