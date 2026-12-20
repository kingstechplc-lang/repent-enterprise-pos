// Repent Enterprise — warehouse update. Warehouses with stock can never be
// deleted — deactivation only, and even that is blocked while any stock remains
// in their locations. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { WAREHOUSE_TYPES } from '@/lib/types';

const patchSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(40).optional(),
  name: z.string().trim().min(1, 'Name is required').max(120).optional(),
  type: z.enum(WAREHOUSE_TYPES).optional(),
  branchId: z.string().min(1).nullish(),
  address: z.string().trim().max(300).nullish(),
  contactPerson: z.string().trim().max(120).nullish(),
  phone: z.string().trim().max(40).nullish(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'warehouses.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const updated = await db.$transaction(async (tx) => {
    const warehouse = await tx.warehouse.findFirst({
      where: { id, orgId },
      include: { branch: { select: { id: true, name: true } } },
    });
    if (!warehouse) throw new ApiError(404, 'NOT_FOUND', 'Warehouse not found.');

    // Deactivation guard: no stock may remain in any of its locations.
    if (input.isActive === false && warehouse.isActive) {
      const stock = await tx.inventoryBalance.aggregate({
        where: { location: { warehouseId: warehouse.id }, quantity: { gt: 0 } },
        _sum: { quantity: true },
      });
      if ((stock._sum.quantity ?? 0) > 0) {
        throw new ApiError(
          409,
          'WAREHOUSE_HAS_STOCK',
          `Cannot deactivate ${warehouse.name}: ${stock._sum.quantity} unit(s) of stock remain across its locations. Transfer or write off the stock first.`,
        );
      }
    }

    const data: Record<string, unknown> = {};
    if (input.code !== undefined && input.code !== warehouse.code) data.code = input.code;
    if (input.name !== undefined) data.name = input.name;
    if (input.type !== undefined) data.type = input.type;
    if (input.address !== undefined) data.address = input.address ?? null;
    if (input.contactPerson !== undefined) data.contactPerson = input.contactPerson ?? null;
    if (input.phone !== undefined) data.phone = input.phone ?? null;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.branchId !== undefined) {
      if (input.branchId) {
        const branch = await tx.branch.findFirst({ where: { id: input.branchId, orgId } });
        if (!branch) throw new ApiError(400, 'BRANCH_INVALID', 'Linked branch not found.');
        data.branchId = branch.id;
      } else {
        data.branchId = null;
      }
    }

    const before = {
      code: warehouse.code, name: warehouse.name, type: warehouse.type,
      branchId: warehouse.branchId, address: warehouse.address,
      contactPerson: warehouse.contactPerson, phone: warehouse.phone,
      isActive: warehouse.isActive,
    };

    try {
      return await tx.warehouse.update({
        where: { id: warehouse.id },
        data,
        include: {
          branch: { select: { id: true, name: true } },
          locations: { orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, type: true, isActive: true } },
        },
      }).then((w) => ({ w, before }));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ApiError(409, 'CODE_TAKEN', `Warehouse code "${String(data.code ?? '')}" is already in use.`);
      }
      throw err;
    }
  });

  const { w: warehouse, before } = updated;
  const changed = Object.entries(before)
    .filter(([k, v]) => (warehouse as Record<string, unknown>)[k] !== v)
    .map(([k]) => k);

  await audit({
    orgId, userId,
    action: 'warehouse.updated', entityType: 'Warehouse', entityId: warehouse.id,
    meta: { code: warehouse.code, changed, isActive: warehouse.isActive },
  });

  return {
    id: warehouse.id,
    code: warehouse.code,
    name: warehouse.name,
    type: warehouse.type,
    address: warehouse.address,
    contactPerson: warehouse.contactPerson,
    phone: warehouse.phone,
    isActive: warehouse.isActive,
    branchId: warehouse.branch?.id ?? null,
    branchName: warehouse.branch?.name ?? null,
    locationCount: warehouse.locations.length,
    activeLocationCount: warehouse.locations.filter((l) => l.isActive).length,
    locations: warehouse.locations,
    changed,
  };
});
