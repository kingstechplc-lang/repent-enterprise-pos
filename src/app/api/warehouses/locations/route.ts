// Repent Enterprise — stock locations registry: list (for selects and management)
// + create. A location belongs to exactly one branch OR one warehouse (XOR).
// NOTE (Task 8-b): this route supersedes the interim GET-only version created
// for order-source selects — the default GET response is unchanged (active
// locations with branch/warehouse names, ordered by code); optional type /
// branchId / warehouseId / includeInactive filters and POST (warehouses.manage)
// were added by the Warehouse Ops agent. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { STOCK_LOCATION_TYPES } from '@/lib/types';

export const GET = route({ permission: 'warehouses.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const type = sp.get('type')?.trim() ?? '';
  const branchId = sp.get('branchId')?.trim() ?? '';
  const warehouseId = sp.get('warehouseId')?.trim() ?? '';
  const storefrontId = sp.get('storefrontId')?.trim() ?? '';
  const includeInactive = sp.get('includeInactive') === 'true';

  const locations = await db.stockLocation.findMany({
    where: {
      orgId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(type && (STOCK_LOCATION_TYPES as readonly string[]).includes(type) ? { type } : {}),
      ...(branchId ? { branchId } : {}),
      ...(warehouseId ? { warehouseId } : {}),
      ...(storefrontId ? { storefrontId } : {}),
    },
    orderBy: { code: 'asc' },
    include: {
      branch: { select: { id: true, name: true } },
      warehouse: { select: { id: true, name: true } },
      storefront: { select: { id: true, name: true } },
    },
  });

  return {
    items: locations.map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name,
      type: l.type,
      isActive: l.isActive,
      branchId: l.branch?.id ?? null,
      branchName: l.branch?.name ?? null,
      warehouseId: l.warehouse?.id ?? null,
      warehouseName: l.warehouse?.name ?? null,
      storefrontId: l.storefront?.id ?? null,
      storefrontName: l.storefront?.name ?? null,
    })),
    total: locations.length,
  };
});

const createSchema = z.object({
  code: z.string().trim().min(1, 'Code is required').max(40),
  name: z.string().trim().min(1, 'Name is required').max(120),
  type: z.enum(STOCK_LOCATION_TYPES),
  branchId: z.string().min(1).nullish(),
  warehouseId: z.string().min(1).nullish(),
  // Optional owning SHOP (storefront) — branch locations only. This is how a
  // shop gets its own stock room / floor so goods can be stocked INTO the shop.
  storefrontId: z.string().min(1).nullish(),
});

export const POST = route({ permission: 'warehouses.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  // XOR: exactly one of branchId / warehouseId must be set.
  if (!!input.branchId === !!input.warehouseId) {
    throw new ApiError(400, 'OWNER_REQUIRED', 'A location must belong to exactly one branch or one warehouse (not both, not neither).');
  }

  const location = await db.$transaction(async (tx) => {
    let branchId: string | null = null;
    let warehouseId: string | null = null;
    if (input.branchId) {
      const branch = await tx.branch.findFirst({ where: { id: input.branchId, orgId } });
      if (!branch) throw new ApiError(400, 'BRANCH_INVALID', 'Owning branch not found.');
      branchId = branch.id;
    }
    if (input.warehouseId) {
      const warehouse = await tx.warehouse.findFirst({ where: { id: input.warehouseId, orgId } });
      if (!warehouse) throw new ApiError(400, 'WAREHOUSE_INVALID', 'Owning warehouse not found.');
      warehouseId = warehouse.id;
    }

    // Shop ownership: only branch locations may belong to a shop, and the shop
    // must sit on the SAME branch so stock never leaks across branches.
    let storefrontId: string | null = null;
    if (input.storefrontId) {
      if (!branchId) throw new ApiError(400, 'OWNER_REQUIRED', 'Only branch locations can belong to a shop.');
      const sf = await tx.storefront.findFirst({ where: { id: input.storefrontId, orgId } });
      if (!sf) throw new ApiError(400, 'STOREFRONT_INVALID', 'Owning shop not found.');
      if (sf.branchId !== branchId) throw new ApiError(400, 'STOREFRONT_BRANCH_MISMATCH', 'The shop must belong to the same branch as the location.');
      storefrontId = sf.id;
    }

    try {
      return await tx.stockLocation.create({
        data: {
          orgId,
          code: input.code,
          name: input.name,
          type: input.type,
          branchId,
          warehouseId,
          storefrontId,
          isActive: true,
        },
        include: {
          branch: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
          storefront: { select: { id: true, name: true } },
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ApiError(409, 'CODE_TAKEN', `Location code "${input.code}" is already in use.`);
      }
      throw err;
    }
  });

  await audit({
    orgId, userId,
    action: 'location.created', entityType: 'StockLocation', entityId: location.id,
    meta: {
      code: location.code, name: location.name, type: location.type,
      branch: location.branch?.name ?? null, warehouse: location.warehouse?.name ?? null, shop: location.storefront?.name ?? null,
    },
  });

  return {
    id: location.id,
    code: location.code,
    name: location.name,
    type: location.type,
    isActive: location.isActive,
    branchId: location.branch?.id ?? null,
    branchName: location.branch?.name ?? null,
    warehouseId: location.warehouse?.id ?? null,
    warehouseName: location.warehouse?.name ?? null,
    storefrontId: location.storefront?.id ?? null,
    storefrontName: location.storefront?.name ?? null,
  };
});
