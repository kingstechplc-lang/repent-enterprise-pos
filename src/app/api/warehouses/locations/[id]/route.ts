// Repent Enterprise — stock location update. Deactivation is blocked while the
// location still holds stock. Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { STOCK_LOCATION_TYPES } from '@/lib/types';

const patchSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120).optional(),
  type: z.enum(STOCK_LOCATION_TYPES).optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'warehouses.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;
  const id = ctx.params.id;

  const location = await db.$transaction(async (tx) => {
    const loc = await tx.stockLocation.findFirst({
      where: { id, orgId },
      include: {
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
      },
    });
    if (!loc) throw new ApiError(404, 'NOT_FOUND', 'Stock location not found.');

    // Deactivation guard: no stock may remain on hand at this location.
    if (input.isActive === false && loc.isActive) {
      const stock = await tx.inventoryBalance.aggregate({
        where: { locationId: loc.id, quantity: { gt: 0 } },
        _sum: { quantity: true },
      });
      if ((stock._sum.quantity ?? 0) > 0) {
        throw new ApiError(
          409,
          'LOCATION_HAS_STOCK',
          `Cannot deactivate ${loc.name}: ${stock._sum.quantity} unit(s) of stock remain on hand. Transfer or write off the stock first.`,
        );
      }
    }

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.type !== undefined) data.type = input.type;
    if (input.isActive !== undefined) data.isActive = input.isActive;

    const before = { name: loc.name, type: loc.type, isActive: loc.isActive };

    const updated = await tx.stockLocation.update({
      where: { id: loc.id },
      data,
      include: {
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
      },
    });
    return { loc: updated, before };
  });

  const changed = Object.entries(location.before)
    .filter(([k, v]) => (location.loc as unknown as Record<string, unknown>)[k] !== v)
    .map(([k]) => k);

  await audit({
    orgId, userId,
    action: 'location.updated', entityType: 'StockLocation', entityId: location.loc.id,
    meta: { code: location.loc.code, changed, isActive: location.loc.isActive },
  });

  return {
    id: location.loc.id,
    code: location.loc.code,
    name: location.loc.name,
    type: location.loc.type,
    isActive: location.loc.isActive,
    branchId: location.loc.branch?.id ?? null,
    branchName: location.loc.branch?.name ?? null,
    warehouseId: location.loc.warehouse?.id ?? null,
    warehouseName: location.loc.warehouse?.name ?? null,
    changed,
  };
});
