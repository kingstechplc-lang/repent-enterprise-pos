// Repent Enterprise — PUBLIC return-request API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// POST /api/public/shop/account/returns — a signed-in customer requests a
// return on their OWN COMPLETED order (order number + the items coming back,
// with quantities bounded server-side by what was actually on the order).
// At most one request per order; staff see it in Online Shop → Returns and
// resolve it with a note the customer reads on their order page. Rate-limited
// by the DB-backed ledger (5 / 10 min).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { shopCustomerFromRequest } from '@/lib/ecommerce/customers';
import { createReturnRequest } from '@/lib/ecommerce/returns';

const itemSchema = z.object({
  itemId: z.string().trim().min(1).max(60),
  quantity: z.coerce.number().int().min(1).max(999),
});

const bodySchema = z.object({
  orderNumber: z.string().trim().min(3).max(40),
  items: z.array(itemSchema).min(1).max(50),
  reason: z.string().trim().min(1).max(800),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const input = validate(bodySchema, ctx.body);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  await enforcePublicAction('public.shop.return', publicClientIp(req));

  const customer = await shopCustomerFromRequest(req, org.id);
  if (!customer) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to request a return.');

  const request = await createReturnRequest(org.id, customer, input.orderNumber, input.items, input.reason);

  return NextResponse.json({ ok: true, data: request });
});
