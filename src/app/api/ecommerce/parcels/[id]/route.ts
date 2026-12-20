// Repent Enterprise — admin order-parcel detail API (e-commerce Task 54).
// Developed and Powered by KINGSTECH PLC.
//
// GET   /api/ecommerce/parcels/{id} — the full label payload (parcel + the
//       ORDER's snapshotted customer/fulfilment/items data). Permission:
//       ecommerce.orders.view.
// PATCH /api/ecommerce/parcels/{id} — the two workflow actions, both
//       Permission: ecommerce.orders.manage:
//         { action: 'PACK' }      CREATED → PACKED    (sealed, label goes on)
//         { action: 'DISPATCH' }   PACKED  → DISPATCHED (left the shelf)
//         { action: 'PRINT' }      records an honest label reprint
//       (cancellation never lands here — orders.ts voids the parcel inside
//       the order-cancel transaction.)
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { getOrderParcel, recordParcelPrinted, transitionOrderParcel } from '@/lib/ecommerce/parcels';

const patchSchema = z.object({
  action: z.enum(['PACK', 'DISPATCH', 'PRINT']),
});

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  return getOrderParcel(ctx.user.orgId as string, ctx.params.id);
});

export const PATCH = route({ permission: 'ecommerce.orders.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body);
  const orgId = ctx.user.orgId as string;
  const userId = ctx.user.id;
  if (input.action === 'PRINT') return recordParcelPrinted(orgId, ctx.params.id);
  return transitionOrderParcel(orgId, userId, ctx.params.id, input.action);
});
