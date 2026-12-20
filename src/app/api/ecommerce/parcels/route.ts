// Repent Enterprise — admin order-parcel API (e-commerce Task 54).
// Developed and Powered by KINGSTECH PLC.
//
// GET  /api/ecommerce/parcels — the Online Shop → Parcels queue.
//      Permission: ecommerce.orders.view (packaging is order fulfilment —
//      the same staff who work the Orders queue see the parcels).
//      Filters: status (exact), q (parcel code / order number), page/pageSize.
// POST /api/ecommerce/parcels — create the ONE parcel for an order.
//      Permission: ecommerce.orders.manage. The server resolves the order and
//      mints the parcel code; the client never supplies identifiers.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { createOrderParcel, listOrderParcels } from '@/lib/ecommerce/parcels';

const querySchema = z.object({
  status: z.enum(['CREATED', 'PACKED', 'DISPATCHED', 'VOID']).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const createSchema = z.object({
  orderId: z.string().trim().min(1).max(64),
  weightGrams: z.coerce.number().int().min(1).max(500_000).nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
});

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  const input = validate(querySchema, Object.fromEntries(ctx.searchParams.entries()));
  return listOrderParcels(ctx.user.orgId as string, {
    status: input.status,
    q: input.q,
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 25,
  });
});

export const POST = route({ permission: 'ecommerce.orders.manage' }, async (ctx) => {
  const input = validate(createSchema, ctx.body);
  return createOrderParcel(ctx.user.orgId as string, ctx.user.id, input.orderId, {
    weightGrams: input.weightGrams ?? null,
    notes: input.notes ?? null,
  });
});
