// Repent Enterprise — active stock locations for PO destination / receiving selects.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'purchases.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const locations = await db.stockLocation.findMany({
    where: { orgId, isActive: true },
    orderBy: [{ code: 'asc' }],
    include: {
      branch: { select: { id: true, name: true } },
      warehouse: { select: { id: true, name: true } },
    },
  });

  return {
    items: locations.map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name,
      type: l.type,
      branchId: l.branch?.id ?? null,
      branchName: l.branch?.name ?? null,
      warehouseId: l.warehouse?.id ?? null,
      warehouseName: l.warehouse?.name ?? null,
    })),
  };
});
