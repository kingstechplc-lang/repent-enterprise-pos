// Repent Enterprise — PUBLIC order placement API (e-commerce Stage 3, no auth).
// Developed and Powered by KINGTECH PLC.
//
// Places an ORDER-INTENT from the visitor's cart (httpOnly cookie token):
//   - The browser NEVER sends item data or prices — lines are re-validated
//     against the live published catalog and priced server-side, then
//     SNAPSHOTTED onto the order.
//   - Unavailable lines block placement (409 UNAVAILABLE_ITEMS with the list).
//   - Success: JSON path returns the placed order; plain-form path (JS off)
//     redirects to the thank-you page (PRG) with the order number.
//   - Failure on the form path redirects back to checkout with an ?err= banner.
//   - The NEW_ORDER staff notification is dispatched via after() — the
//     customer's response is never delayed by notification delivery.
//   - Throttled by the DB-backed PublicAction ledger (default 5 / 10 min) —
//     the strictest public budget in the system.
import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { cartTokenFromRequest, ensureCart } from '@/lib/ecommerce/cart';
import { placeOrderFromCart, type PlacedOrder } from '@/lib/ecommerce/orders';
import { notify } from '@/lib/notifications';

const bodySchema = z.object({
  customerName: z.string().trim().min(1).max(160),
  customerPhone: z.string().trim().min(1).max(40),
  customerEmail: z.string().trim().max(160).optional().nullable(),
  fulfilment: z.enum(['PICKUP', 'DELIVERY']),
  address: z.string().trim().max(600).optional().nullable(),
  note: z.string().max(600).optional().nullable(),
});

/** Thank-you path — clean /thanks on the future shop domain, else /shop/thanks. */
function thanksPath(req: NextRequest): string {
  const configured = shopHost();
  if (!configured) return '/shop/thanks';
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '')
    .split(',')[0].trim().toLowerCase();
  return host === configured ? '/thanks' : '/shop/thanks';
}

const jsonOk = (data: unknown) => NextResponse.json({ ok: true, data });

export const POST = route({ public: true }, async (ctx) => {
  const isForm = !(ctx.req.headers.get('content-type') || '').includes('application/json');
  let raw: Record<string, unknown>;
  if (isForm) {
    const form = await ctx.req.formData();
    const flat: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (typeof v === 'string') flat[k] = v;
    raw = flat;
  } else {
    raw = (ctx.body ?? {}) as Record<string, unknown>;
  }
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  // Strictest budget in the system — DB-backed, cross-instance.
  await enforcePublicAction('public.shop.order', publicClientIp(ctx.req));

  const token = cartTokenFromRequest(ctx.req);
  const { cartId } = await ensureCart(org.id, token);

  let order: PlacedOrder;
  try {
    order = await placeOrderFromCart(org.id, cartId, {
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerEmail: input.customerEmail ?? null,
      fulfilment: input.fulfilment,
      address: input.address ?? null,
      note: input.note ?? null,
    });
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      // JS-off: bounce back to checkout with an honest, URL-encoded banner.
      const url = new URL('/shop/checkout', ctx.req.nextUrl.origin);
      url.searchParams.set('err', err.message);
      return NextResponse.redirect(url, 303);
    }
    throw err;
  }

  // Staff alert — never blocks/delays the customer's response (Task 42 after() pattern).
  after(async () => {
    await notify({
      orgId: org.id,
      event: 'NEW_ORDER',
      title: `New online order ${order.number}`,
      body: `${input.customerName} placed order ${order.number} for ${order.itemCount} item(s) — GH₵ ${(order.itemsTotal / 100).toFixed(2)} (${input.fulfilment === 'DELIVERY' ? 'delivery' : 'pickup'}). Confirm it in Online Shop → Orders.`,
      link: '#ecommerce',
    });
  });

  if (isForm) {
    const url = new URL(thanksPath(ctx.req), ctx.req.nextUrl.origin);
    url.searchParams.set('o', order.number);
    return NextResponse.redirect(url, 303);
  }
  return jsonOk({ order });
});
