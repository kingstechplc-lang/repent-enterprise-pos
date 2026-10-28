// Repent Enterprise — branches: list (used by filter selects across the app) +
// branch creation with an auto-provisioned sales floor and first register.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

export const branchCreateSchema = z.object({
  code: z.string().trim().min(2, 'Code must be at least 2 characters.').max(16, 'Code must be at most 16 characters.')
    .regex(/^[A-Za-z0-9-]+$/, 'Code may only contain letters, numbers and dashes.'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120, 'Name must be at most 120 characters.'),
  address: optStr(300),
  phone: optStr(40),
  email: optStr(120),
  timezone: z.string().trim().min(1).max(64).default('Africa/Accra'),
});

export const GET = route({}, async (ctx) => {
  const orgId = ctx.user.orgId;
  if (!orgId) return { items: [] };
  const branchScope = resolveBranchScope(ctx.user, ctx.searchParams.get('branchId'));
  // Administration UI asks for inactive branches too; filter selects keep the default.
  const includeInactive = ctx.searchParams.get('includeInactive') === 'true';
  const branches = await db.branch.findMany({
    where: {
      orgId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(branchScope ? { id: branchScope } : {}),
    },
    orderBy: { name: 'asc' },
    select: {
      id: true, code: true, name: true, address: true, phone: true, email: true,
      isActive: true, timezone: true, createdAt: true,
      _count: { select: { users: true, registers: true, stockLocations: true, sales: true } },
    },
  });
  return {
    items: branches.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      address: b.address,
      phone: b.phone,
      email: b.email,
      timezone: b.timezone,
      isActive: b.isActive,
      createdAt: b.createdAt,
      staffCount: b._count.users,
      registerCount: b._count.registers,
      locationCount: b._count.stockLocations,
      salesCount: b._count.sales,
    })),
  };
});

export const POST = route({ permission: 'branches.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(branchCreateSchema, ctx.body);
  const code = data.code.toUpperCase();

  const [dupeBranch, dupeLocation] = await Promise.all([
    db.branch.findFirst({ where: { orgId, code } }),
    db.stockLocation.findFirst({ where: { orgId, code: `SL-${code}` } }),
  ]);
  if (dupeBranch) throw new ApiError(409, 'CODE_TAKEN', `Branch code "${code}" is already in use.`);
  if (dupeLocation) throw new ApiError(409, 'CODE_TAKEN', `Location code "SL-${code}" is already in use.`);

  const { branch, location, register } = await db.$transaction(async (tx) => {
    const branch = await tx.branch.create({
      data: {
        orgId,
        code,
        name: data.name,
        address: data.address ?? null,
        phone: data.phone ?? null,
        email: data.email ?? null,
        timezone: data.timezone,
      },
    });
    // Every branch gets a sales floor so stock can be held and sold immediately.
    const location = await tx.stockLocation.create({
      data: { orgId, branchId: branch.id, code: `SL-${code}`, name: `${data.name} — Sales Floor`, type: 'SALES_FLOOR' },
    });
    const register = await tx.register.create({
      data: { orgId, branchId: branch.id, name: 'Register 1' },
    });
    return { branch, location, register };
  });

  await audit({
    orgId,
    branchId: branch.id,
    userId: ctx.user.id,
    action: 'branch.created',
    entityType: 'Branch',
    entityId: branch.id,
    meta: { code: branch.code, name: branch.name, timezone: branch.timezone, salesFloor: location.code, register: register.name },
  });

  return {
    id: branch.id,
    code: branch.code,
    name: branch.name,
    timezone: branch.timezone,
    salesFloorLocation: { id: location.id, code: location.code },
    register: { id: register.id, name: register.name },
  };
});
