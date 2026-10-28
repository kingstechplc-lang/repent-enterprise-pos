// Repent Enterprise — parked sale actions: resume or cancel.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const POST = route({ permission: 'sales.create' }, async (ctx) => {
  const input = validate(z.object({ action: z.enum(['resume', 'cancel']) }), ctx.body);
  const parked = await db.parkedSale.findUnique({ where: { id: ctx.params.id } });
  if (!parked || parked.status !== 'PARKED') throw new ApiError(404, 'NOT_FOUND', 'Parked sale not found.');
  if (parked.userId !== ctx.user.id && !ctx.user.isSuperAdmin && !ctx.user.permissions.includes('registers.reconcile')) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only manage your own parked sales.');
  }
  await db.parkedSale.update({ where: { id: parked.id }, data: { status: input.action === 'resume' ? 'RESUMED' : 'CANCELLED' } });
  await audit({
    orgId: parked.orgId, branchId: parked.branchId, userId: ctx.user.id,
    action: input.action === 'resume' ? 'pos.sale_resumed' : 'pos.sale_cancel_parked',
    entityType: 'ParkedSale', entityId: parked.id,
  });
  return { cart: input.action === 'resume' ? JSON.parse(parked.cart) : null };
});
