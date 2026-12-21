// Repent Enterprise — PUBLIC own-order cancellation API (Task 61).
// Developed and Powered by KINGSTECH PLC.
//
// POST /api/public/shop/account/orders — a signed-in customer cancels their
// OWN PENDING order (before our team confirms it by phone). Ownership is
// scoped by the session customer; someone else's order number simply does
// not exist here (404, never an enumeration oracle). The staff-grade cancel
// pipeline runs: held stock released, any parcel voided, a timeline event
// with the customer's own reason, then the lifecycle SMS + in-app bell.
// Form → 303 PRG back to the order page with an honest banner; JSON for
// future clients. DB-backed rate limit: 5 cancels / 10 min.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { cancelOwnShopOrder, shopCustomerFromRequest } from '@/lib/ecommerce/customers';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';

const bodySchema = z.object({
  action: z.literal('cancel'),
  orderNumber: z.string().trim().min(3).max(40),
  reason: z.string().trim().min(3).max(300),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  await enforcePublicAction('public.shop.order-cancel', publicClientIp(req));

  const customer = await shopCustomerFromRequest(req, org.id);
  if (!customer) {
    if (isForm) return shopRedirect(req, '/shop/login', { next: 'account' });
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to manage your orders.');
  }

  try {
    const result = await cancelOwnShopOrder(org.id, customer.id, input.orderNumber, input.reason);
    if (isForm) {
      return shopRedirect(req, `/shop/account/o/${encodeURIComponent(result.number)}`, { saved: 'cancelled' });
    }
    return NextResponse.json({ ok: true, data: result });
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, `/shop/account/o/${encodeURIComponent(input.orderNumber)}`, { err: err.message });
    }
    throw err;
  }
});
