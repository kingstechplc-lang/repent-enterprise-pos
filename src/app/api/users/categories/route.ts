// Repent Enterprise — category options for the POS access editor in the staff
// module. Scoped to users.view so every manager who can open the Staff tab can
// also set POS category restrictions, independent of products.view.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'users.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const categories = await db.category.findMany({
    where: { orgId, isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: {
      id: true, name: true, parentId: true,
      parent: { select: { name: true } },
      _count: { select: { products: true } },
    },
  });
  return {
    items: categories.map((c) => ({
      id: c.id,
      name: c.parent ? `${c.parent.name} › ${c.name}` : c.name,
      productCount: c._count.products,
    })),
  };
});
