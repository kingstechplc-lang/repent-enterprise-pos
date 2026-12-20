// Repent Enterprise — gateway refunds (admin). Safe-refund rules (binding):
//  - Only a SUCCESSFUL (provider-verified) payment can be refunded.
//  - The refund is created at Paystack and recorded as PENDING here.
//  - It is only ever marked PROCESSED when Paystack confirms it (the
//    refund.processed webhook, or a provider status check) — never on the
//    initiation response alone.
//  - Full refunds default to the whole collected amount; partial refunds must
//    be smaller. Partial amounts must respect Paystack's pesewa arithmetic.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { createRefund, checkRefund, paystackConfigured } from '@/lib/paystack';

const refundSchema = z.object({
  reference: z.string().min(1),
  amount: z.number().int().positive().nullish(), // pesewas; null/omitted = full refund
  note: z.string().max(300).nullish(),
});

export const POST = route({ permission: 'payments.gateway.manage' }, async (ctx) => {
  const input = validate(refundSchema, ctx.body);
  const orgId = ctx.user.orgId!;
  if (!paystackConfigured()) throw new ApiError(503, 'PAYSTACK_NOT_CONFIGURED', 'The Paystack gateway is not configured on this deployment.');

  const gp = await db.gatewayPayment.findFirst({
    where: { reference: input.reference, orgId },
    include: { refunds: true, sale: { select: { code: true, status: true } }, shopOrder: { select: { number: true, status: true } } },
  });
  if (!gp) throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment attempt not found.');
  if (gp.status !== 'successful') {
    throw new ApiError(409, 'NOT_REFUNDABLE', `Only provider-verified successful payments can be refunded (this attempt is ${gp.status}).`);
  }

  // ---- Amount guard: full or partial, never more than what was collected,
  //      and never more than not-yet-refunded. Integer pesewas throughout. ----
  const alreadyRefunded = gp.refunds
    .filter((r) => r.status === 'pending' || r.status === 'processed')
    .reduce((s, r) => s + r.amount, 0);
  const refundable = gp.amount - alreadyRefunded;
  if (refundable <= 0) throw new ApiError(409, 'ALREADY_REFUNDED', 'This payment has already been fully refunded (or a refund is pending).');
  const amount = input.amount ?? refundable;
  if (amount > refundable) {
    throw new ApiError(400, 'REFUND_EXCEEDS_COLLECTED', `Only GH₵ ${(refundable / 100).toFixed(2)} remains refundable on this payment.`);
  }

  // ---- Create the refund at Paystack ----
  const created = await createRefund({
    providerRefOrReference: gp.providerRef ?? gp.reference,
    amountPesewas: input.amount ?? undefined,
  });

  const refund = await db.gatewayRefund.create({
    data: {
      gatewayPaymentId: gp.id,
      amount,
      status: 'pending', // NEVER claimed processed before the provider confirms
      providerRef: created.refundId,
      providerStatus: created.status,
      note: input.note ?? null,
      initiatedById: ctx.user.id,
    },
  });

  await audit({
    orgId, userId: ctx.user.id, action: 'payment.gateway.refund_initiated', entityType: 'GatewayRefund', entityId: refund.id,
    // Stage 5: the payment may collect for an online-shop order — name whichever it belongs to.
    meta: { reference: gp.reference, saleCode: gp.sale?.code, orderNumber: gp.shopOrder?.number, amount, providerRef: created.refundId, providerStatus: created.status, note: input.note ?? null },
  });

  return {
    refundId: refund.id,
    providerRef: created.refundId,
    status: 'pending',
    amount,
    note: created.status === 'processed'
      ? 'Paystack reports this refund as processed. It is recorded as provider-confirmed.'
      : 'Refund requested at Paystack. It is recorded as PENDING until Paystack confirms it (webhook or a status check will update it).',
  };
});

// ---- Check a refund's status with the provider (manual refresh) ----
export const PATCH = route({ permission: 'payments.gateway.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const refundId = String(ctx.body?.refundId ?? '');
  if (!refundId) throw new ApiError(400, 'REFUND_ID_REQUIRED', 'Provide the refund id.');
  const refund = await db.gatewayRefund.findFirst({
    where: { id: refundId, payment: { orgId } },
    include: { payment: true },
  });
  if (!refund) throw new ApiError(404, 'REFUND_NOT_FOUND', 'Refund not found.');
  if (refund.status === 'processed') return { refund: { ...refund, status: 'processed' } };

  const live = refund.providerRef ? await checkRefund(refund.providerRef) : null;
  if (live) {
    const status = live.status === 'processed' ? 'processed' : live.status === 'abandoned' ? 'abandoned' : live.status === 'failed' ? 'failed' : 'pending';
    await db.gatewayRefund.update({
      where: { id: refund.id },
      data: { status, providerStatus: live.status, confirmedAt: status === 'processed' ? new Date() : null },
    });
    if (status === 'processed') {
      await db.notification.create({
        data: {
          orgId, title: 'Gateway refund processed',
          body: `Paystack confirmed the refund of GH₵ ${(refund.amount / 100).toFixed(2)} on ${refund.payment.reference}.`,
          type: 'INFO',
        },
      });
    }
    await audit({
      orgId, userId: ctx.user.id, action: 'payment.gateway.refund_status_checked', entityType: 'GatewayRefund', entityId: refund.id,
      meta: { reference: refund.payment.reference, providerRef: refund.providerRef, status },
    });
  }
  const fresh = await db.gatewayRefund.findUnique({ where: { id: refund.id } });
  return { refund: fresh };
});
