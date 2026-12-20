// Repent Enterprise — admin online-order detail + status transition API
// (e-commerce Stage 3). Developed and Powered by KINGSTECH PLC.
//
// GET    /api/ecommerce/orders/{id} — full detail: items (snapshots), customer
//         contact, fulfilment, events timeline. Permission: ecommerce.orders.view.
// PATCH  /api/ecommerce/orders/{id} — staff status transition through the
//         strict state machine (PENDING→CONFIRMED→READY→COMPLETED, or →CANCELLED
//         with a mandatory reason from any live state). Every transition writes
//         a timeline event + audit log. Permission: ecommerce.orders.manage.
import { z } from 'zod';
import { route, validate } from '@/lib/api';
import { getShopOrder, transitionShopOrder } from '@/lib/ecommerce/orders';

const patchSchema = z
  .object({
    status: z.enum(['CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED']),
    note: z.string().trim().max(300).optional().nullable(),
    cancelReason: z.string().trim().max(300).optional().nullable(),
  })
  .refine((v) => v.status !== 'CANCELLED' || (v.cancelReason && v.cancelReason.length >= 3), {
    message: 'A cancellation reason is required.',
    path: ['cancelReason'],
  });

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  return getShopOrder(ctx.user.orgId!, ctx.params.id ?? '');
});

export const PATCH = route({ permission: 'ecommerce.orders.manage' }, async (ctx) => {
  const input = validate(patchSchema, ctx.body ?? {});
  return transitionShopOrder(
    ctx.user.orgId!,
    ctx.user.id,
    ctx.params.id ?? '',
    input.status,
    input.note ?? null,
    input.cancelReason ?? null
  );
});
