// Repent Enterprise — parked (suspended) sales: park, list, resume, cancel.
import { z } from 'zod';
import { route, validate, requireBranch, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const POST = route({ permission: 'sales.create' }, async (ctx) => {
  const schema = z.object({
    branchId: z.string(),
    reference: z.string().max(60).nullish(),
    customerName: z.string().max(120).nullish(),
    cart: z.any(), // cart snapshot JSON (validated size)
  });
  const input = validate(schema, ctx.body);
  const branchId = requireBranch(ctx.user, input.branchId);
  const cartStr = JSON.stringify(input.cart);
  if (cartStr.length > 20000) return { parked: false, error: 'Cart too large' };
  const parked = await db.parkedSale.create({
    data: {
      orgId: ctx.user.orgId!, branchId, userId: ctx.user.id,
      reference: input.reference ?? null, customerName: input.customerName ?? null,
      cart: cartStr, status: 'PARKED',
    },
  });
  await audit({ orgId: ctx.user.orgId, branchId, userId: ctx.user.id, action: 'pos.sale_parked', entityType: 'ParkedSale', entityId: parked.id });
  return { id: parked.id, parked: true };
});

export const GET = route({ permission: 'sales.create' }, async (ctx) => {
  const branchId = ctx.searchParams.get('branchId');
  const rows = await db.parkedSale.findMany({
    where: {
      status: 'PARKED',
      ...(ctx.user.branchId ? { branchId: ctx.user.branchId } : branchId ? { branchId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return {
    items: rows.map((r) => ({
      id: r.id, reference: r.reference, customerName: r.customerName,
      createdAt: r.createdAt, cart: JSON.parse(r.cart),
    })),
  };
});
