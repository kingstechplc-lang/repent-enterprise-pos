// Repent Enterprise — PUBLIC online-order payment API (e-commerce Stage 5).
// Developed and Powered by KINGSTECH PLC.
//
// Hosted Paystack checkout for an online-shop order. Two actions:
//   POST /api/public/shop/payment  { o, pt? }  — start (or resume) the
//        attempt: creates the GatewayPayment row server-priced from the
//        order (NEVER a browser amount) and returns Paystack's hosted
//        checkout URL. Plain-form requests are 303-redirected straight to
//        the hosted page (zero-JS payment).
//   GET  /api/public/shop/payment?o=…&pt=…     — status poll for the
//        thank-you page island. Throttled server-side: at most one real
//        Paystack verification per attempt per 5 seconds (lastCheckedAt),
//        exactly like the POS status route.
//
// AUTHORIZATION — a capability, never a session requirement:
//   - Guest: the order number + the RAW payment token shown once in the
//     thank-you URL (only its sha256 is stored; sequential numbers alone
//     are worthless).
//   - Signed-in customers may use their shop session instead (the order
//     must be THEIRS — customerId-scoped, 404 for anyone else's number).
//
// SECURITY (Stage 0 audit §17 lineage):
//   - Hosted checkout ONLY: Paystack collects all card/MoMo details on its
//     own page — this API never sees, stores or forwards them. The direct
//     MoMo charge API stays cashier-mediated at the POS.
//   - The amount is ALWAYS the server-recorded order total — items plus the
//     snapshotted delivery fee (integer pesewas — Paystack's smallest GHS
//     unit; exact integer, no floats).
//   - One live attempt per order: resuming returns the SAME checkout URL;
//     a different attempt requires the previous one to be terminal.
//   - DB-backed rate limits: 6 starts / 10 min, 180 polls / 10 min per IP.
// Task 74: both handlers run on PUBLIC routes (no authenticated route()
// wrapper — which is what injects dashboard-stored gateway credentials into
// process.env), so each loads the merged credential view explicitly BEFORE
// any paystackConfigured() gate or Paystack verification: the start gate and
// the status poll see the same gateway the POS does, on every instance.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { shopCustomerFromRequest } from '@/lib/ecommerce/customers';
import {
  findShopOrderForPayment,
  findAccountShopOrderForPayment,
  getPublicPaymentState,
  shopOrderTotal,
  type PayableShopOrder,
} from '@/lib/ecommerce/payments';
import { shopPath, readFormOrJson, isFormRequest } from '@/lib/ecommerce/public-form';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';
import { db } from '@/lib/db';
import {
  paystackConfigured,
  buildPaymentReference,
  initializeCheckout,
} from '@/lib/paystack';
import { GATEWAY_PENDING_STATUSES, PAYMENT_TTL_MINUTES, syncGatewayPayment } from '@/lib/payments/gateway';

const postSchema = z.object({
  o: z.string().trim().min(1).max(40),
  pt: z.string().trim().max(128).optional().nullable(),
});

const jsonOk = (data: unknown) => NextResponse.json({ ok: true, data });

/** Resolve the payable order for THIS visitor: token capability OR own session. */
async function resolvePayableOrder(
  req: NextRequest,
  orgId: string,
  number: string,
  rawToken: string | null
): Promise<PayableShopOrder | null> {
  if (rawToken) {
    return findShopOrderForPayment(orgId, number, rawToken);
  }
  const customer = await shopCustomerFromRequest(req, orgId).catch(() => null);
  if (!customer) return null;
  return findAccountShopOrderForPayment(orgId, customer.id, number);
}

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(postSchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting orders right now.');

  await enforcePublicAction('public.shop.payment', publicClientIp(req));

  const order = await resolvePayableOrder(req, org.id, input.o, input.pt ?? null);
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found. Check the link from your order confirmation page.');

  // Honest gateways only: a dead option never reaches Paystack. Task 74: the
  // merged credential view (Dashboard Integrations first, env fallback) is
  // loaded BEFORE the gate — without it a cold public-only instance refused
  // with 503 even though the admin had configured the gateway in-app.
  await ensureIntegrationCredentials(org.id);
  if (!paystackConfigured()) {
    throw new ApiError(503, 'PAYSTACK_NOT_CONFIGURED', 'Online payment is not available right now. Our team will settle payment with you on collection or delivery.');
  }
  if (order.paymentMethod !== 'PAYSTACK') {
    throw new ApiError(400, 'NOT_ONLINE_ORDER', 'This order is not set up for online payment — it is settled on collection or delivery.');
  }
  if (order.paymentStatus === 'PAID') {
    throw new ApiError(409, 'ALREADY_PAID', 'This order is already paid. Thank you!');
  }
  if (order.status === 'CANCELLED') {
    throw new ApiError(409, 'ORDER_CANCELLED', 'This order was cancelled, so it cannot be paid. Place a new order if you still want the items.');
  }
  if (order.status === 'COMPLETED') {
    throw new ApiError(409, 'ORDER_COMPLETED', 'This order is already completed.');
  }

  // ---- One live attempt at a time: resume returns the SAME hosted page ----
  const active = await db.gatewayPayment.findFirst({
    where: { shopOrderId: order.id, status: { in: [...GATEWAY_PENDING_STATUSES] } },
    orderBy: { createdAt: 'desc' },
  });
  if (active?.authorizationUrl) {
    const payload = {
      reference: active.reference,
      authorizationUrl: active.authorizationUrl,
      amount: active.amount,
      expiresAt: active.expiresAt,
      resumed: true,
    };
    return isForm ? NextResponse.redirect(payload.authorizationUrl, 303) : jsonOk(payload);
  }
  if (active) {
    // A live attempt without a URL is an inconsistency — close it and start fresh.
    await db.gatewayPayment.updateMany({
      where: { id: active.id, status: { in: [...GATEWAY_PENDING_STATUSES] } },
      data: { status: 'failed', failureReason: 'Live attempt had no checkout URL', lastCheckedAt: new Date() },
    });
  }

  // ---- Create the attempt (server-priced, hosted checkout mode) ----
  // Stage 6: the charge is the PAYABLE total — items plus the snapshotted
  // zone fee (a zone-less/pickup order keeps deliveryFee 0; the math holds).
  const amount = shopOrderTotal(order); // trusted, integer pesewas
  if (amount <= 0) throw new ApiError(400, 'INVALID_AMOUNT', 'This order has a zero total — nothing to pay online.');
  const reference = buildPaymentReference(order.number);
  const expiresAt = new Date(Date.now() + PAYMENT_TTL_MINUTES * 60 * 1000);
  const email = order.customerEmail?.trim() || `${reference.toLowerCase()}@checkout.repententerprise.com`;

  const created = await db.gatewayPayment.create({
    data: {
      orgId: order.orgId,
      branchId: order.branchId, // PICKUP branch; DELIVERY orders have none — by design
      provider: 'paystack',
      reference,
      shopOrderId: order.id,
      mode: 'checkout',
      channel: null,
      customerEmail: email,
      amount,
      currency: 'GHS',
      status: 'pending',
      expiresAt,
    },
  });

  // The hosted page returns the customer to the SAME thank-you page, carrying
  // the payment token (when the visitor used one) so the panel keeps working.
  const origin = (req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https') + '://' +
    (req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || req.headers.get('host') || 'repent-enterprise-pos.vercel.app');
  const callback = new URL(shopPath(req, '/shop/thanks'), origin);
  callback.searchParams.set('o', order.number);
  if (input.pt) callback.searchParams.set('pt', input.pt);
  callback.searchParams.set('payref', reference);

  try {
    const checkout = await initializeCheckout({ amountPesewas: amount, reference, email, callbackUrl: callback.toString() });
    await db.gatewayPayment.update({
      where: { id: created.id },
      data: { authorizationUrl: checkout.authorizationUrl, status: 'processing', providerStatus: 'checkout_open' },
    });
    await audit({
      orgId: order.orgId,
      action: 'payment.gateway.shop_initiated',
      entityType: 'GatewayPayment',
      entityId: created.id,
      meta: { reference, orderNumber: order.number, amount, mode: 'checkout', customerInitiated: true },
    });
    const payload = {
      reference,
      authorizationUrl: checkout.authorizationUrl,
      amount,
      expiresAt,
      resumed: false,
    };
    return isForm ? NextResponse.redirect(payload.authorizationUrl, 303) : jsonOk(payload);
  } catch (err: any) {
    // Provider rejected the attempt — the order stays unpaid & pending; the
    // customer sees the provider's honest message and can retry.
    const message = err instanceof ApiError ? err.message : 'Could not start the payment at Paystack. Please try again.';
    await db.gatewayPayment.update({
      where: { id: created.id },
      data: { status: 'failed', failureReason: message.slice(0, 300), lastCheckedAt: new Date() },
    });
    await audit({
      orgId: order.orgId, outcome: 'FAILURE',
      action: 'payment.gateway.initiation_failed',
      entityType: 'GatewayPayment', entityId: created.id,
      reason: message.slice(0, 200),
      meta: { reference, orderNumber: order.number, amount, mode: 'checkout' },
    });
    if (isForm) {
      const back = new URL(shopPath(req, '/shop/thanks'), origin);
      back.searchParams.set('o', order.number);
      if (input.pt) back.searchParams.set('pt', input.pt);
      back.searchParams.set('perr', message.slice(0, 200));
      return NextResponse.redirect(back, 303);
    }
    throw err instanceof ApiError ? err : new ApiError(502, 'PAYSTACK_ERROR', message);
  }
});

export const GET = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');

  await enforcePublicAction('public.shop.payment-status', publicClientIp(req));

  // Task 74: the throttled sync below verifies with Paystack on this PUBLIC
  // route — the merged credential view must be loaded first (cached per TTL
  // window; env-only on DB failure).
  await ensureIntegrationCredentials(org.id);

  const number = (ctx.searchParams.get('o') ?? '').trim();
  const token = (ctx.searchParams.get('pt') ?? '').trim() || null;
  const order = await resolvePayableOrder(req, org.id, number, token);
  if (!order) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  // Throttled verification: the island can poll freely; Paystack is asked at
  // most once every 5 seconds per attempt (mirrors the POS status route).
  const attempt = await db.gatewayPayment.findFirst({
    where: { shopOrderId: order.id },
    orderBy: { createdAt: 'desc' },
  });
  if (attempt && GATEWAY_PENDING_STATUSES.includes(attempt.status as any)) {
    const fresh = attempt.lastCheckedAt && Date.now() - attempt.lastCheckedAt.getTime() < 5000;
    if (!fresh) {
      await syncGatewayPayment(attempt, 'poll').catch(() => null); // unreachable provider keeps the state — next poll retries
    }
  }

  return jsonOk(await getPublicPaymentState(order));
});
