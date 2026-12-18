// Repent Enterprise — admin online-order queue list API (e-commerce Stage 3).
// Developed and Powered by KINGTECH PLC.
//
// GET /api/ecommerce/orders — the #/ecommerce → Orders queue. Permission:
// ecommerce.orders.view. Filters: status (exact), q (number / customer name /
// phone), page/pageSize. Sorted newest-first.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { listShopOrders } from '@/lib/ecommerce/orders';

const querySchema = z.object({
  status: z.enum(['PENDING', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED']).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  const input = validate(querySchema, Object.fromEntries(ctx.searchParams.entries()));
  const orgId = ctx.user.orgId as string;
  return listShopOrders(orgId, {
    status: input.status,
    q: input.q,
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 25,
  });
});
