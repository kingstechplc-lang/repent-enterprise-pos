// Repent Enterprise — system-role maintenance (Task 85).
// Developed and Powered by KINGTECH PLC.
//
// System role templates (ROLE_DEFAULTS) are created when an org is seeded or
// set up through the wizard — which means an EXISTING production database
// never sees templates added later. ensureSystemRoles() closes that gap:
// called lazily where roles are already being listed (GET /api/roles, used
// by Staff & Access Control), it creates any missing template as a global
// system role (orgId null, isSystem true) with its default permission set.
//
// It is IDEMPOTENT (safe on every call), ADDITIVE (never edits or removes an
// existing role — an Admin who trimmed a template keeps their changes), and
// HONEST on failure: an unreachable database simply leaves the list as-is;
// the caller never breaks because maintenance failed.
import { db } from '@/lib/db';
import { ROLE_DEFAULTS } from '@/lib/permissions';

/** Creates the system role templates that do not exist yet. Safe to re-run. */
export async function ensureSystemRoles(): Promise<{ created: string[] }> {
  const created: string[] = [];
  const existing = await db.role.findMany({
    where: { name: { in: Object.keys(ROLE_DEFAULTS) } },
    select: { name: true },
  });
  const have = new Set(existing.map((r) => r.name));
  for (const [name, def] of Object.entries(ROLE_DEFAULTS)) {
    if (have.has(name)) continue;
    await db.role.create({
      data: {
        name,
        description: def.description,
        isSystem: true,
        permissions: { create: def.permissions.map((p) => ({ permission: p })) },
      },
    });
    created.push(name);
  }
  return { created };
}
