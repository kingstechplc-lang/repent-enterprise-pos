// Repent Enterprise — PUBLIC order placement API (e-commerce Stages 3–4).
// Developed and Powered by KINGSTECH PLC.
//
// Places an order from the visitor's cart (httpOnly cookie token):
//   - The browser NEVER sends item data or prices — lines are re-validated
//     against the live published catalog and priced server-side, then
//     SNAPSHOTTED onto the order. Stage 4 additionally RESERVES real stock
//     (PICKUP: the chosen branch; DELIVERY: the branch holding the most) so
//     concurrent orders can never oversell.
//   - Signed-in customers (shop_session): the order links to their account
//     (history + prefill); guest orders capture contact details as before.
//   - Success: JSON returns the placed order; plain-form (JS off) redirects to
//     the thank-you page (PRG). Failure on the form path bounces to checkout
//     with an ?err= banner.
//   - The NEW_ORDER staff notification is dispatched via after() — the
//     customer's response is never delayed by notification delivery.
//   - PENDING orders past the reservation TTL are expired opportunistically
//     (bounded sweep) before this placement — stock is never held hostage.
//   - Stage 6: DELIVERY orders carry the chosen delivery zone (zoneId) when
//     the org has active zones — the server re-validates it and snapshots
//     the rate (placeOrderFromCart does the authoritative check).
//   - Stage 7: the optional couponCode is validated against the server's
//     own items total and its discount SNAPSHOTTED at placement; the atomic
//     claim happens inside the placement transaction (coupons.ts).
//   - Throttled by the DB-backed PublicAction ledger (default 5 / 10 min).
import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { cartTokenFromRequest, ensureCart } from '@/lib/ecommerce/cart';
import { db } from '@/lib/db';
import {
  expirePendingShopOrders,
  placeOrderFromCart,
  type PlacedOrder,
} from '@/lib/ecommerce/orders';
import {
  addShopCustomerAddress,
  shopCustomerFromRequest,
} from '@/lib/ecommerce/customers';
import { notify } from '@/lib/notifications';
import { sendOrderSmsByOrderId } from '@/lib/ecommerce/order-sms';
import { notifyShopOrderCustomer } from '@/lib/ecommerce/customer-notifications';
import { shopOrderTotal } from '@/lib/ecommerce/payments';
import { isFormRequest, readFormOrJson, formFlag, shopPath, shopRedirect } from '@/lib/ecommerce/public-form';

const bodySchema = z.object({
  customerName: z.string().trim().min(1).max(160),
  customerPhone: z.string().trim().min(1).max(40),
  customerEmail: z.string().trim().max(160).optional().nullable(),
  fulfilment: z.enum(['PICKUP', 'DELIVERY']),
  address: z.string().trim().max(600).optional().nullable(),
  note: z.string().max(600).optional().nullable(),
  // Stage 4 additions:
  branchId: z.string().trim().max(60).optional().nullable(), // PICKUP branch
  addressId: z.string().trim().max(60).optional().nullable(), // saved address (DELIVERY)
  saveAddress: z.string().optional().nullable(), // save the entered address (signed-in)
  // Stage 6: the chosen delivery zone (required for DELIVERY when the org
  // has active zones — placeOrderFromCart enforces the honest boundary).
  zoneId: z.string().trim().max(60).optional().nullable(),
  // Stage 7: the optional coupon code — validated server-side against the
  // items total and claimed atomically inside the placement transaction.
  couponCode: z.string().trim().max(64).optional().nullable(),
  // Stage 5 addition:
  paymentMethod: z.enum(['COD', 'PAYSTACK']).default('COD'), // online payment only when the gateway is configured
});

const jsonOk = (data: unknown) => NextResponse.json({ ok: true, data });

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  // Strictest budget in the system — DB-backed, cross-instance.
  await enforcePublicAction('public.shop.order', publicClientIp(req));

  // Session customer (guest = null). A signed-in placement carries the
  // account email identity — the optional form email never overrides it.
  const customer = await shopCustomerFromRequest(req, org.id);
  const customerEmail = customer ? customer.email : input.customerEmail && input.customerEmail.trim() !== '' ? input.customerEmail.trim() : null;

  // Saved-address resolution (DELIVERY, signed-in): the chosen saved address's
  // TEXT is copied onto the order — ownership checked, never trusting ids.
  let address = input.address ?? null;
  if (input.addressId) {
    if (!customer) throw new ApiError(400, 'VALIDATION_ERROR', 'Sign in to use a saved address.');
    const saved = await db.shopCustomerAddress.findFirst({
      where: { id: input.addressId, customerId: customer.id },
      select: { address: true },
    });
    if (!saved) throw new ApiError(400, 'VALIDATION_ERROR', 'That saved address was not found.');
    address = saved.address;
  }

  const token = cartTokenFromRequest(req);
  const { cartId } = await ensureCart(org.id, token);

  // Opportunistic expiry sweep (bounded) — stale PENDING reservations are
  // released before this placement takes new stock.
  await expirePendingShopOrders(org.id).catch(() => 0);

  let order: PlacedOrder;
  try {
    order = await placeOrderFromCart(
      org.id,
      cartId,
      {
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerEmail,
        fulfilment: input.fulfilment,
        address,
        note: input.note ?? null,
      },
      {
        customerId: customer?.id ?? null,
        branchId: input.branchId ?? null,
        zoneId: input.zoneId ?? null,
        couponCode: input.couponCode ?? null,
        paymentMethod: input.paymentMethod,
      }
    );
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      // JS-off: bounce back to checkout with an honest, URL-encoded banner.
      return shopRedirect(req, '/shop/checkout', { err: err.message });
    }
    throw err;
  }

  // Best-effort: remember the delivery address for next time (signed-in only,
  // never fails the placement that already succeeded).
  if (customer && input.fulfilment === 'DELIVERY' && address && formFlag(input.saveAddress ?? undefined) && !input.addressId) {
    await addShopCustomerAddress(org.id, customer.id, {
      label: 'Delivery address',
      recipientName: input.customerName,
      phone: input.customerPhone,
      address,
    }).catch(() => null);
  }

  // Staff alert — never blocks/delays the customer's response (after() pattern).
  // Task 48: the customer's own PLACED lifecycle SMS rides the same after().
  // Stage 6: the amount is the PAYABLE total (items + snapshotted zone fee)
  // and the delivery mention names the zone + its fee when one was chosen.
  after(async () => {
    const totalGhs = (shopOrderTotal(order) / 100).toFixed(2);
    const fulfilmentLabel =
      input.fulfilment === 'DELIVERY'
        ? `delivery${order.deliveryZoneName ? ` (${order.deliveryZoneName}, fee GH₵ ${(order.deliveryFee / 100).toFixed(2)})` : ''}`
        : `pickup${order.branchName ? ` at ${order.branchName}` : ''}`;
    const couponLabel =
      order.couponCode && order.discountAmount > 0
        ? ` Coupon ${order.couponCode} applied — GH₵ ${(order.discountAmount / 100).toFixed(2)} off.`
        : '';
    await notify({
      orgId: org.id,
      event: 'NEW_ORDER',
      title: `New online order ${order.number}`,
      body: `${input.customerName} placed order ${order.number} for ${order.itemCount} item(s) — GH₵ ${totalGhs} (${fulfilmentLabel}; ${order.paymentMethod === 'PAYSTACK' ? 'customer chose ONLINE PAYMENT — it confirms itself when the payment verifies' : 'payment on collection/delivery (COD)'}).${couponLabel} Stock is reserved. Confirm it in Online Shop → Orders.`,
      link: '#ecommerce',
    });
    await sendOrderSmsByOrderId(org.id, order.id, 'PLACED');
    // Task 60 — the customer's own in-app bell: the placed-order row with a
    // link to follow it (guest orders no-op inside).
    await notifyShopOrderCustomer(org.id, order.id, 'PLACED');
  });

  if (isForm) {
    const url = new URL(shopPath(req, '/shop/thanks'), req.nextUrl.origin);
    url.searchParams.set('o', order.number);
    // Stage 5: the raw payment token rides the PRG redirect ONCE — it unlocks
    // the payment panel for guests (sha256 is all the database ever stores).
    if (order.paymentToken) url.searchParams.set('pt', order.paymentToken);
    return NextResponse.redirect(url, 303);
  }
  return jsonOk({ order });
});
