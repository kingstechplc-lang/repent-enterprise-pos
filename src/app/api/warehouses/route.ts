// Repent Enterprise — warehouses: list with locations + create.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { WAREHOUSE_TYPES } from '@/lib/types';

export const GET = route({ permission: 'warehouses.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const warehouses = await db.warehouse.findMany({
    where: { orgId },
    orderBy: { code: 'asc' },
    include: {
      branch: { select: { id: true, name: true } },
      locations: {
        orderBy: { code: 'asc' },
        select: { id: true, code: true, name: true, type: true, isActive: true },
      },
    },
  });

  const items = warehouses.map((w) => ({
    id: w.id,
    code: w.code,
    name: w.name,
    type: w.type,
    address: w.address,
    contactPerson: w.contactPerson,
    phone: w.phone,
    isActive: w.isActive,
    branchId: w.branch?.id ?? null,
    branchName: w.branch?.name ?? null,
    locationCount: w.locations.length,
    activeLocationCount: w.locations.filter((l) => l.isActive).length,
    locations: w.locations,
  }));

  return { items, total: items.length };
});

const createSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(40),
  name: z.string().trim().min(1, 'Name is required').max(120),
  type: z.enum(WAREHOUSE_TYPES),
  branchId: z.string().min(1).nullish(),
  address: z.string().trim().max(300).nullish(),
  contactPerson: z.string().trim().max(120).nullish(),
  phone: z.string().trim().max(40).nullish(),
});

export const POST = route({ permission: 'warehouses.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  const warehouse = await db.$transaction(async (tx) => {
    let branchId: string | null = null;
    if (input.branchId) {
      const branch = await tx.branch.findFirst({ where: { id: input.branchId, orgId } });
      if (!branch) throw new ApiError(400, 'BRANCH_INVALID', 'Linked branch not found.');
      branchId = branch.id;
    }

    try {
      return await tx.warehouse.create({
        data: {
          orgId,
          code: input.code,
          name: input.name,
          type: input.type,
          branchId,
          address: input.address ?? null,
          contactPerson: input.contactPerson ?? null,
          phone: input.phone ?? null,
          isActive: true,
        },
        include: {
          branch: { select: { id: true, name: true } },
          locations: { select: { id: true } },
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ApiError(409, 'CODE_TAKEN', `Warehouse code "${input.code}" is already in use.`);
      }
      throw err;
    }
  });

  await audit({
    orgId, userId,
    action: 'warehouse.created', entityType: 'Warehouse', entityId: warehouse.id,
    meta: { code: warehouse.code, name: warehouse.name, type: warehouse.type, branch: warehouse.branch?.name ?? null },
  });

  return {
    id: warehouse.id,
    code: warehouse.code,
    name: warehouse.name,
    type: warehouse.type,
    isActive: warehouse.isActive,
    branchId: warehouse.branch?.id ?? null,
    branchName: warehouse.branch?.name ?? null,
    locationCount: 0,
    locations: [],
  };
});
