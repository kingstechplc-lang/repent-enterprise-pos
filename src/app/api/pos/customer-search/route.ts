// Repent Enterprise — POS customer search (lightweight, for checkout attachment).
import { route, resolveBranchScope } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'pos.access' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const q = (ctx.searchParams.get('q') ?? '').trim();
  if (q.length < 2) return { items: [] };
  const customers = await db.customer.findMany({
    where: {
      orgId,
      isActive: true,
      OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }],
    },
    select: { id: true, name: true, phone: true, code: true, loyaltyAccount: { select: { pointsBalance: true } } },
    take: 8,
    orderBy: { name: 'asc' },
  });
  return {
    items: customers.map((c) => ({ id: c.id, name: c.name, phone: c.phone, code: c.code, loyaltyPoints: c.loyaltyAccount?.pointsBalance ?? 0 })),
  };
});
