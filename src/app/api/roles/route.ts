// Repent Enterprise — roles: directory with permission arrays and user counts,
// plus custom role creation. Every permission must exist in the catalog
// (src/lib/permissions.ts) — deny-by-default, no free-form grants.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { PERMISSIONS } from '@/lib/permissions';
import { ensureSystemRoles } from '@/lib/roles';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

export const roleCreateSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters.').max(60, 'Role name must be at most 60 characters.')
    .regex(/^[A-Za-z0-9 &_'-]+$/, 'Role name may only contain letters, numbers, spaces and \' & _ -'),
  description: optStr(300),
  permissions: z.array(z.string()).min(1, 'Select at least one permission.').max(200),
}).superRefine((data, ctx) => {
  const unknown = data.permissions.filter((p) => !(p in PERMISSIONS));
  if (unknown.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['permissions'], message: `Unknown permission(s): ${unknown.join(', ')}.` });
  }
  if (new Set(data.permissions).size !== data.permissions.length) {
    ctx.addIssue({ code: 'custom', path: ['permissions'], message: 'Duplicate permissions are not allowed.' });
  }
});

export const GET = route({ permission: 'users.view' }, async (ctx) => {
  const orgId = ctx.user.orgId;
  // Task 85 — lazily create any system role template this database has never
  // seen (e.g. WEBSITE_MANAGER / ONLINE_SHOP_MANAGER added after the org was
  // set up). Additive + idempotent; a maintenance failure never breaks the
  // listing — the Admin simply retries on the next visit.
  try {
    await ensureSystemRoles();
  } catch { /* listing stays honest with whatever exists */ }
  const roles = await db.role.findMany({
    where: { OR: [{ orgId: null }, ...(orgId ? [{ orgId }] : [])] },
    orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
    include: {
      permissions: { select: { permission: true } },
      _count: { select: { users: true } },
    },
  });

  return {
    items: roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      orgId: r.orgId,
      permissions: r.permissions.map((p) => p.permission).sort(),
      permissionCount: r.permissions.length,
      userCount: r._count.users,
    })),
  };
});

export const POST = route({ permission: 'roles.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(roleCreateSchema, ctx.body);

  // Guard reserved names — only one SUPER_ADMIN template may exist.
  if (data.name.toUpperCase() === 'SUPER_ADMIN') {
    throw new ApiError(409, 'NAME_TAKEN', 'SUPER_ADMIN is a reserved system role name.');
  }
  const existing = await db.role.findUnique({ where: { name: data.name } });
  if (existing) throw new ApiError(409, 'NAME_TAKEN', `Role name "${data.name}" is already in use.`);

  const role = await db.role.create({
    data: {
      orgId,
      name: data.name,
      description: data.description ?? null,
      isSystem: false,
      permissions: { create: data.permissions.map((p) => ({ permission: p })) },
    },
    include: { permissions: { select: { permission: true } } },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'role.created',
    entityType: 'Role',
    entityId: role.id,
    meta: { name: role.name, permissionCount: role.permissions.length, permissions: role.permissions.map((p) => p.permission) },
  });

  return { id: role.id, name: role.name, permissionCount: role.permissions.length };
});
