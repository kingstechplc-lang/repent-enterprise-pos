// Repent Enterprise — admin RETURNS API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// GET (ecommerce.orders.view) /api/ecommerce/returns?status=OPEN — the
//   customer return-request queue. Resolution actions (orders.manage) live
//   at /api/ecommerce/returns/[id].
//
// HONEST SETTLEMENT REMINDERS carried in the admin UI: goods re-enter stock
// ONLY through the existing inspected POS Returns flow (Returns module);
// refunds for online-paid orders are provider-level (Paystack); COD refunds
// are settled in person when the goods come back.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { listReturnRequests } from '@/lib/ecommerce/returns';

const querySchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'REJECTED']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(querySchema, Object.fromEntries(ctx.searchParams.entries()));
  return listReturnRequests(orgId, { status: input.status, page: input.page ?? 1, pageSize: 20 });
});
