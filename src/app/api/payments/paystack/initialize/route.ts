// Repent Enterprise — initialize a gateway payment attempt for a pending sale.
// The amount comes from the trusted sale record (never the browser). Mobile
// Money goes through Paystack's charge API (approval prompt on the customer's
// phone); card/bank go through hosted checkout (redirect).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit, requireBranch } from '@/lib/api';
import { db } from '@/lib/db';
import { GATEWAY_PENDING_STATUSES, PAYMENT_TTL_MINUTES } from '@/lib/payments/gateway';
import {
  paystackConfigured, paystackSecret, buildPaymentReference, normalizeGhanaPhone,
  networkForPhone, chargeMobileMoney, initializeCheckout, MOMO_PROVIDERS, type MomoProvider,
} from '@/lib/paystack';

const schema = z.object({
  branchId: z.string().min(1).optional(),
  saleId: z.string().min(1),
  channel: z.enum(['mobile_money', 'checkout']),
  momoProvider: z.enum(['mtn', 'vod', 'atl']).nullish(),
  phone: z.string().max(20).nullish(),
});

export const POST = route({ permission: 'sales.create' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  if (!paystackConfigured() || !paystackSecret()) {
    throw new ApiError(503, 'PAYSTACK_NOT_CONFIGURED', 'The Paystack payment gateway is not configured on this deployment. Ask KINGSTECH PLC to configure PAYSTACK_SECRET_KEY, then complete Paystack onboarding in docs/PAYSTACK_INTEGRATION.md.');
  }
  const orgId = ctx.user.orgId!;

  // ---- Load & guard the sale ----
  const sale = await db.sale.findFirst({
    where: { id: input.saleId, orgId },
    include: { customer: true, gatewayPayments: { orderBy: { createdAt: 'desc' }, take: 1 } },
  });
  if (!sale) throw new ApiError(404, 'SALE_NOT_FOUND', 'Sale not found.');
  if (sale.status !== 'PENDING_PAYMENT') {
    throw new ApiError(409, 'SALE_NOT_PENDING', `Sale ${sale.code} is ${sale.status} — only unpaid pending sales can be paid online.`);
  }
  if (input.branchId) requireBranch(ctx.user, input.branchId);
  else requireBranch(ctx.user, sale.branchId);

  // ---- One live attempt at a time ----
  const active = sale.gatewayPayments.find((gp) => GATEWAY_PENDING_STATUSES.includes(gp.status as any));
  if (active) {
    const sameIntent = (input.channel === 'mobile_money' && active.channel === 'mobile_money') ||
      (input.channel === 'checkout' && active.channel === null);
    if (sameIntent) {
      // Double click / refresh: return the live attempt instead of a second one.
      return {
        reference: active.reference,
        status: active.status,
        channel: active.channel,
        momoProvider: active.momoProvider,
        displayText: active.displayText,
        authorizationUrl: active.authorizationUrl,
        amount: active.amount,
        expiresAt: active.expiresAt,
        resumed: true,
      };
    }
    throw new ApiError(409, 'ATTEMPT_ACTIVE', `Attempt ${active.reference} is still live. Check its status or cancel it before starting a different one.`);
  }

  // ---- Amount: ALWAYS the server-recorded sale total (pesewas == Paystack's
  //      smallest GHS unit — exact integer, no browser amount is ever read) ----
  const amount = sale.total;
  if (amount <= 0) throw new ApiError(400, 'INVALID_AMOUNT', 'This sale has a zero total.');

  // ---- Customer contact (Paystack requires an email; synthesize one when the
  //      customer has none — MoMo customers rarely do) ----
  const customerEmail = sale.customer?.email?.trim() || null;

  // ---- Build the attempt row ----
  const reference = buildPaymentReference(sale.code);
  const expiresAt = new Date(Date.now() + PAYMENT_TTL_MINUTES * 60 * 1000);
  const mode = input.channel === 'mobile_money' ? 'charge' : 'checkout';

  let email = customerEmail;
  let phone: string | null = null;
  let momoProvider: MomoProvider | null = null;

  if (input.channel === 'mobile_money') {
    momoProvider = (input.momoProvider ?? null) as MomoProvider | null;
    if (!momoProvider || !MOMO_PROVIDERS[momoProvider]) {
      throw new ApiError(400, 'PROVIDER_REQUIRED', 'Select the customer\u2019s Mobile Money network (MTN, Telecel or AirtelTigo).');
    }
    const normalized = normalizeGhanaPhone(input.phone ?? '');
    if (!normalized) throw new ApiError(400, 'INVALID_PHONE', 'Enter a valid Ghana mobile number (e.g. 024 123 4567).');
    const inferred = networkForPhone(normalized);
    if (inferred && inferred !== momoProvider) {
      throw new ApiError(400, 'PROVIDER_MISMATCH', `That number looks like ${MOMO_PROVIDERS[inferred].label} but ${MOMO_PROVIDERS[momoProvider].label} was selected. Check the network.`);
    }
    phone = normalized;
    email = customerEmail ?? `${phone}@momo.repententerprise.com`;
  } else {
    email = customerEmail ?? `${reference.toLowerCase()}@checkout.repententerprise.com`;
  }

  const created = await db.gatewayPayment.create({
    data: {
      orgId, branchId: sale.branchId, provider: 'paystack', reference,
      saleId: sale.id, mode, channel: input.channel === 'mobile_money' ? 'mobile_money' : null,
      momoProvider, customerPhone: phone, customerEmail: email,
      amount, currency: 'GHS', status: 'pending',
      expiresAt, createdBy: ctx.user.id,
    },
  });

  // ---- Call Paystack ----
  try {
    if (input.channel === 'mobile_money') {
      const charge = await chargeMobileMoney({
        amountPesewas: amount, reference, email, phone: phone!, provider: momoProvider!,
      });
      const updated = await db.gatewayPayment.update({
        where: { id: created.id },
        data: { status: 'processing', providerStatus: charge.status, displayText: charge.displayText },
      });
      await audit({
        orgId, branchId: sale.branchId, userId: ctx.user.id,
        action: 'payment.gateway.initiated', entityType: 'GatewayPayment', entityId: created.id,
        meta: { reference, saleCode: sale.code, amount, mode, momoProvider, phone },
      });
      return {
        reference: updated.reference, status: updated.status, channel: 'mobile_money',
        momoProvider, displayText: updated.displayText ?? 'Ask the customer to approve the payment prompt on their phone.',
        amount, expiresAt, resumed: false,
      };
    }

    // Hosted checkout
    const origin = (ctx.req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https') + '://' +
      (ctx.req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || ctx.req.headers.get('host') || 'repent-enterprise-pos.vercel.app');
    const callbackUrl = `${origin}/?payref=${encodeURIComponent(reference)}`;
    const checkout = await initializeCheckout({ amountPesewas: amount, reference, email, callbackUrl });
    const updated = await db.gatewayPayment.update({
      where: { id: created.id },
      data: { authorizationUrl: checkout.authorizationUrl, status: 'processing', providerStatus: 'checkout_open' },
    });
    await audit({
      orgId, branchId: sale.branchId, userId: ctx.user.id,
      action: 'payment.gateway.initiated', entityType: 'GatewayPayment', entityId: created.id,
      meta: { reference, saleCode: sale.code, amount, mode: 'checkout' },
    });
    return {
      reference: updated.reference, status: 'processing', channel: 'checkout',
      authorizationUrl: checkout.authorizationUrl, amount, expiresAt, resumed: false,
    };
  } catch (err: any) {
    // Provider rejected the attempt (validation/auth/rate limit). The sale stays
    // unpaid & pending; the cashier sees the provider's message and can retry.
    const message = err?.code === 'PAYSTACK_ERROR' || err instanceof ApiError ? err.message : 'Could not start the payment at Paystack. Try again.';
    await db.gatewayPayment.update({
      where: { id: created.id },
      data: { status: 'failed', failureReason: message.slice(0, 300), lastCheckedAt: new Date() },
    });
    await audit({
      orgId, branchId: sale.branchId, userId: ctx.user.id, outcome: 'FAILURE',
      action: 'payment.gateway.initiation_failed', entityType: 'GatewayPayment', entityId: created.id,
      reason: message.slice(0, 200),
      meta: { reference, saleCode: sale.code, amount, mode },
    });
    throw err instanceof ApiError ? err : new ApiError(502, 'PAYSTACK_ERROR', message);
  }
});
