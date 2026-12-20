// Repent Enterprise — PUBLIC coupon check API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// POST /api/public/shop/coupon { code } — the checkout "Apply code" preview.
// The discount is validated against the SERVER-computed items total of the
// visitor's cart (cookie token) — the browser never sends an amount. This is
// CONVENIENCE ONLY: placeOrderFromCart re-validates and atomically re-claims
// the coupon at placement; a code that dies in between gets the honest error
// there and no order is placed. JSON-only (the plain-form path carries the
// code through placement itself). Rate-limited by the DB-backed ledger
// (default 20 / 5 min) so codes cannot be brute-forced from this endpoint.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { cartTokenFromRequest, getCartByToken } from '@/lib/ecommerce/cart';
import { couponDiscountLabel, validateCouponForOrder } from '@/lib/ecommerce/coupons';

const bodySchema = z.object({
  code: z.string().trim().min(1).max(64),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const input = validate(bodySchema, ctx.body);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  await enforcePublicAction('public.shop.coupon', publicClientIp(req));

  // Server-computed cart total — the preview is honest about what is in the
  // cart right now, unavailable lines excluded exactly like placement does.
  const token = cartTokenFromRequest(req);
  const cart = await getCartByToken(org.id, token);
  const itemsTotal = cart.lines.filter((l) => l.available).reduce((n, l) => n + l.lineTotal, 0);
  if (itemsTotal <= 0) {
    throw new ApiError(400, 'CART_EMPTY', 'Add something to your cart before applying a coupon.');
  }

  const { coupon, discount } = await validateCouponForOrder(org.id, input.code, itemsTotal);

  return NextResponse.json({
    ok: true,
    data: {
      code: coupon.code,
      discount,
      // what the coupon does ("5% off" / "GH₵ 5.00 off") — the exact pesewas
      // come in `discount`; the summary line formats money client-side.
      discountText: couponDiscountLabel(coupon, org.currencySymbol || 'GH₵'),
      itemsTotal,
    },
  });
});
