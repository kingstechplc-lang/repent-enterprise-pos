// Repent Enterprise — tax categories (read-only listing for form selects).
// Full tax configuration is managed by the Settings module.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'products.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const rows = await db.taxCategory.findMany({
    where: { orgId },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    select: { id: true, name: true, rateBp: true, isDefault: true, isActive: true },
  });
  return {
    items: rows.map((t) => ({
      id: t.id,
      name: t.name,
      rateBp: t.rateBp,
      ratePercent: t.rateBp / 100,
      isDefault: t.isDefault,
      isActive: t.isActive,
    })),
  };
});
