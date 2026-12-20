// Repent Enterprise — PUBLIC shop cart API (e-commerce Stage 3, no auth).
// Developed and Powered by KINGSTECH PLC.
//
// One route, four honest verbs — POST carries an `action` discriminator
// (add | update | remove | clear) so BOTH delivery styles work:
//   - fetch islands (JS on): JSON bodies → JSON responses (updated cart);
//   - plain HTML forms (JS off): urlencoded bodies → 303 redirect back to the
//     cart page (classic PRG — the customer sees their cart after every
//     mutation, and the Set-Cookie travels on the redirect).
// Security invariants: the browser only ever sends slugs + quantities; the
// cart row is resolved from the httpOnly cookie token; prices/totals are
// ALWAYS recomputed server-side on every read. Cart writes are throttled by
// the DB-backed PublicAction ledger (cross-instance); reads use the in-memory
// limiter in their own bucket (they are idempotent, cheap and not sensitive).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { enforceRateLimit, publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import {
  addToCart,
  cartTokenFromRequest,
  ensureCart,
  getCartByToken,
  removeFromCart,
  setCartCookie,
  updateCartLine,
  type PublicCart,
} from '@/lib/ecommerce/cart';

const mutationSchema = z.object({
  action: z.enum(['add', 'update', 'remove', 'clear']),
  slug: z.string().trim().max(160).optional(),
  quantity: z.coerce.number().int().min(0).max(999).optional(),
});

/** A shop-disabled storefront serves an empty cart on reads and refuses writes. */
async function cartContext() {
  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  return { org, enabled: config.enabled };
}

const jsonOk = (data: unknown) => NextResponse.json({ ok: true, data });

/** Cart-page path for PRG redirects — clean /cart on the future shop domain,
 *  /shop/cart everywhere else (same host logic as the storefront's links). */
function cartRedirectPath(req: NextRequest): string {
  const configured = shopHost();
  if (!configured) return '/shop/cart';
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '')
    .split(',')[0].trim().toLowerCase();
  return host === configured ? '/cart' : '/shop/cart';
}

export const GET = route({ public: true }, async (ctx) => {
  // Reads: own in-memory bucket (idempotent, cheap, not sensitive).
  const verdict = enforceRateLimit(ctx.req, 'public.shop.cart.read', 120);
  if (!verdict.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down and try again shortly.', details: { retryAfterSeconds: verdict.retryAfterSeconds } } },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } },
    );
  }
  const { org, enabled } = await cartContext();
  if (!enabled) {
    return jsonOk({ cart: { lines: [], itemCount: 0, itemsTotal: 0, unavailableCount: 0, promotionDiscount: 0, promotions: [] } satisfies PublicCart });
  }
  const token = cartTokenFromRequest(ctx.req);
  return jsonOk({ cart: await getCartByToken(org.id, token) });
});

export const POST = route({ public: true }, async (ctx) => {
  const isForm = !(ctx.req.headers.get('content-type') || '').includes('application/json');
  let input: z.infer<typeof mutationSchema>;
  if (isForm) {
    const form = await ctx.req.formData();
    const flat: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (typeof v === 'string') flat[k] = v;
    input = validate(mutationSchema, flat);
  } else {
    input = validate(mutationSchema, ctx.body ?? {});
  }

  const { org, enabled } = await cartContext();
  if (!enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  // Writes: DB-backed ledger — the budget holds across ALL serverless instances.
  await enforcePublicAction('public.shop.cart', publicClientIp(ctx.req));

  const token = cartTokenFromRequest(ctx.req);
  const { cartId, token: finalToken, isNew } = await ensureCart(org.id, token);

  let cart: PublicCart;
  switch (input.action) {
    case 'add': {
      if (!input.slug) throw new ApiError(400, 'VALIDATION_ERROR', 'A product is required.');
      const qty = input.quantity && input.quantity > 0 ? input.quantity : 1;
      cart = await addToCart(org.id, cartId, input.slug, qty);
      break;
    }
    case 'update': {
      if (!input.slug) throw new ApiError(400, 'VALIDATION_ERROR', 'A product is required.');
      cart = await updateCartLine(org.id, cartId, input.slug, input.quantity ?? 0);
      break;
    }
    case 'remove': {
      if (!input.slug) throw new ApiError(400, 'VALIDATION_ERROR', 'A product is required.');
      cart = await removeFromCart(org.id, cartId, input.slug, false);
      break;
    }
    case 'clear': {
      cart = await removeFromCart(org.id, cartId, null, true);
      break;
    }
  }

  // Plain-form path: PRG to the cart page (Set-Cookie rides the redirect).
  if (isForm) {
    const res = NextResponse.redirect(new URL(cartRedirectPath(ctx.req), ctx.req.nextUrl.origin), 303);
    if (isNew) setCartCookie(res, finalToken);
    return res;
  }
  const res = jsonOk({ cart });
  if (isNew) setCartCookie(res, finalToken);
  return res;
});
