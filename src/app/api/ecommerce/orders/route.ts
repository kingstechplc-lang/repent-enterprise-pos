// Repent Enterprise — admin online-order queue list API (e-commerce Stages 3–4).
// Developed and Powered by KINGSTECH PLC.
//
// GET /api/ecommerce/orders — the #/ecommerce → Orders queue. Permission:
// ecommerce.orders.view. Filters: status (exact), q (number / customer name /
// phone), page/pageSize. Sorted newest-first. Stage 4: each list load also
// runs the bounded PENDING-expiry sweep, so stale reservations release and
// the queue always shows the honest state — no cron, no manual step.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { expirePendingShopOrders, listShopOrders } from '@/lib/ecommerce/orders';

const querySchema = z.object({
  status: z.enum(['PENDING', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED']).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  const input = validate(querySchema, Object.fromEntries(ctx.searchParams.entries()));
  const orgId = ctx.user.orgId as string;

  // Bounded opportunistic sweep — expired PENDING orders release their stock
  // and surface as CANCELLED with the auto-expiry reason in this very list.
  await expirePendingShopOrders(orgId).catch(() => 0);

  return listShopOrders(orgId, {
    status: input.status,
    q: input.q,
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 25,
  });
});
