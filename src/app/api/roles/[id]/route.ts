// Repent Enterprise — role editing: description + permission grants.
// System roles keep their name (template identity) but their permission sets can
// be tuned; the SUPER_ADMIN role is editable only by a super administrator.
// Roles are never deleted — deactivate usage by reassigning staff instead
// (foreign keys from users and audit history depend on them).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { PERMISSIONS } from '@/lib/permissions';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const patchSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters.').max(60).optional(),
  description: optStr(300).optional(),
  permissions: z.array(z.string()).min(1, 'A role needs at least one permission.').max(200).optional(),
}).superRefine((data, ctx) => {
  if (data.permissions) {
    const unknown = data.permissions.filter((p) => !(p in PERMISSIONS));
    if (unknown.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['permissions'], message: `Unknown permission(s): ${unknown.join(', ')}.` });
    }
    if (new Set(data.permissions).size !== data.permissions.length) {
      ctx.addIssue({ code: 'custom', path: ['permissions'], message: 'Duplicate permissions are not allowed.' });
    }
  }
});

export const PATCH = route({ permission: 'roles.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const role = await db.role.findUnique({ where: { id }, include: { permissions: { select: { permission: true } } } });
  if (!role) throw new ApiError(404, 'NOT_FOUND', 'Role not found.');
  // Custom roles belong to one org; system templates are shared.
  if (role.orgId && role.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Role not found.');

  if (role.name === 'SUPER_ADMIN' && !ctx.user.isSuperAdmin) {
    throw new ApiError(403, 'FORBIDDEN', 'Only a super administrator can modify the SUPER_ADMIN role.');
  }

  const data = validate(patchSchema, ctx.body);

  if (data.name !== undefined && data.name !== role.name) {
    if (role.isSystem) {
      throw new ApiError(409, 'SYSTEM_ROLE_IMMUTABLE', 'System role names cannot be changed. Permissions and description may still be edited.');
    }
    if (data.name.toUpperCase() === 'SUPER_ADMIN') {
      throw new ApiError(409, 'NAME_TAKEN', 'SUPER_ADMIN is a reserved system role name.');
    }
    const existing = await db.role.findUnique({ where: { name: data.name } });
    if (existing) throw new ApiError(409, 'NAME_TAKEN', `Role name "${data.name}" is already in use.`);
  }

  const currentPerms = new Set(role.permissions.map((p) => p.permission));
  const newPerms = data.permissions ? new Set(data.permissions) : null;

  // Apply in one transaction so a partial grant set never lands.
  const updated = await db.$transaction(async (tx) => {
    const r = await tx.role.update({
      where: { id },
      data: {
        ...(data.name !== undefined && !role.isSystem ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description ?? null } : {}),
      },
    });
    if (newPerms) {
      await tx.rolePermission.deleteMany({ where: { roleId: id, permission: { notIn: [...newPerms] } } });
      const toAdd = [...newPerms].filter((p) => !currentPerms.has(p));
      if (toAdd.length > 0) {
        await tx.rolePermission.createMany({ data: toAdd.map((p) => ({ roleId: id, permission: p })) });
      }
    }
    return tx.role.findUnique({ where: { id }, include: { permissions: { select: { permission: true } } } });
  });

  const finalPerms = (updated?.permissions ?? []).map((p) => p.permission).sort();
  const added = newPerms ? [...newPerms].filter((p) => !currentPerms.has(p)).sort() : [];
  const removed = newPerms ? [...currentPerms].filter((p) => !newPerms!.has(p)).sort() : [];

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'role.updated',
    entityType: 'Role',
    entityId: id,
    meta: {
      name: updated?.name ?? role.name,
      changed: [
        ...(data.description !== undefined && (data.description ?? null) !== role.description ? ['description'] : []),
        ...(data.name !== undefined && data.name !== role.name ? ['name'] : []),
        ...(newPerms ? ['permissions'] : []),
      ],
      permissionsAdded: added,
      permissionsRemoved: removed,
      permissionCount: finalPerms.length,
    },
  });

  return {
    id,
    name: updated?.name ?? role.name,
    permissionCount: finalPerms.length,
    permissionsAdded: added,
    permissionsRemoved: removed,
  };
});
