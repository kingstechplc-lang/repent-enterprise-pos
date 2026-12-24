// Repent Enterprise — Paystack webhook: signed, idempotent, verified.
// Developed and Powered by KINGSTECH PLC.
//
// SECURITY & CORRECTNESS (binding):
//  - The RAW request body is HMAC-SHA512'd with the webhook secret (dedicated
//    PAYSTACK_WEBHOOK_SECRET when set, otherwise the secret key — Paystack's
//    default) and compared timing-safely against x-paystack-signature. Invalid
//    or missing signatures are rejected with 401 and audited.
//  - A charge.success webhook NEVER completes a sale by itself: the payment is
//    re-verified against Paystack's verify API (reference, amount, currency and
//    status must all match) inside syncGatewayPayment before finalization.
//  - Duplicate deliveries are detected via the attempt's status (atomic claim)
//    and counted; they can never complete, refund or duplicate anything.
//  - Verifiably-processed (or deliberately ignored) events answer 200 so
//    Paystack stops retrying; failures answer 500 so Paystack retries later.
//
// This route intentionally does NOT use the shared route() wrapper: it needs
// the raw request bytes, and its authentication IS the HMAC signature.
import { NextRequest, NextResponse } from 'next/server';
import { createHmac, timingSafeEqual } from 'crypto';
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { paystackWebhookSecret } from '@/lib/paystack';
import { syncGatewayPayment, GATEWAY_PENDING_STATUSES } from '@/lib/payments/gateway';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function ip(req: NextRequest): string | undefined {
  return req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined;
}

function validSignature(raw: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac('sha512', secret).update(raw, 'utf8').digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function snap(obj: unknown): string | null {
  try {
    const s = JSON.stringify(obj);
    return s && s.length > 4000 ? s.slice(0, 4000) : s;
  } catch { return null; }
}

export async function POST(req: NextRequest) {
  // Credential resolution (Task 71): the webhook has no signed-in user, so it
  // resolves dashboard-entered credentials explicitly — freshest row wins
  // (single-org deployments; see integrations-config.ts for the multi-org note).
  await ensureIntegrationCredentials();
  const secret = paystackWebhookSecret();
  if (!secret) {
    return NextResponse.json({ ok: false, error: { code: 'PAYSTACK_NOT_CONFIGURED', message: 'Webhook secret is not configured on this deployment.' } }, { status: 503 });
  }

  const raw = await req.text();
  const signature = req.headers.get('x-paystack-signature');
  if (!validSignature(raw, signature, secret)) {
    await audit({
      action: 'payment.gateway.webhook_invalid_signature', outcome: 'FAILURE',
      reason: 'HMAC-SHA512 signature missing or invalid',
      meta: { ip: ip(req), bodyHead: raw.slice(0, 200) },
    });
    return NextResponse.json({ ok: false, error: { code: 'INVALID_SIGNATURE', message: 'Webhook signature is invalid.' } }, { status: 401 });
  }

  let event: { event?: string; data?: Record<string, any> };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: true, ignored: 'malformed-json' }, { status: 200 });
  }
  const type = event.event ?? '';
  const data = event.data ?? {};

  try {
    // ---------------- charge.* ----------------
    if (type === 'charge.success' || type === 'charge.failed' || type === 'charge.reversed') {
      const reference = String(data.reference ?? '');
      if (!reference) return NextResponse.json({ ok: true, ignored: 'no-reference' }, { status: 200 });

      const gp = await db.gatewayPayment.findUnique({ where: { reference }, include: { sale: true } });
      if (!gp) {
        // Unknown to us (maybe another app on this account) — acknowledge so
        // Paystack stops retrying, and leave an audit trace.
        await audit({ action: 'payment.gateway.webhook_unknown_reference', meta: { reference, event: type, ip: ip(req) } });
        return NextResponse.json({ ok: true, ignored: 'unknown-reference' }, { status: 200 });
      }

      await db.gatewayPayment.update({ where: { id: gp.id }, data: { webhookCount: { increment: 1 }, rawSnapshot: snap(data) } });

      const wasPending = GATEWAY_PENDING_STATUSES.includes(gp.status as any);
      if (!wasPending) {
        // Duplicate delivery of an already-terminal attempt — idempotent NO-OP.
        await db.gatewayPayment.update({ where: { id: gp.id }, data: { duplicateEvents: { increment: 1 } } });
        await audit({
          orgId: gp.orgId, action: 'payment.gateway.webhook_duplicate', entityType: 'GatewayPayment', entityId: gp.id,
          meta: { reference, event: type, currentStatus: gp.status },
        });
        return NextResponse.json({ ok: true, duplicate: true, status: gp.status }, { status: 200 });
      }

      // Verified state machine: re-checks with Paystack before anything completes.
      const outcome = await syncGatewayPayment(gp, 'webhook');
      await audit({
        orgId: gp.orgId, action: 'payment.gateway.webhook_processed', entityType: 'GatewayPayment', entityId: gp.id,
        meta: { reference, event: type, result: outcome.status, completed: outcome.completed ?? false, mismatch: outcome.mismatch ?? false },
        ...(outcome.mismatch ? { outcome: 'FAILURE' as const } : {}),
      });
      return NextResponse.json({ ok: true, status: outcome.status }, { status: 200 });
    }

    // ---------------- refund.* ----------------
    if (type === 'refund.processed' || type === 'refund.pending' || type === 'refund.failed') {
      // Refund events carry data.id (refund id) + data.transaction_reference or
      // data.transaction (the transaction reference / id being refunded).
      const refundId = data.id != null ? String(data.id) : null;
      const txRef = String(data.transaction_reference ?? data.transaction ?? '');
      let refund: { id: string; amount: number; providerRef: string | null; gatewayPaymentId: string; payment: { orgId: string; reference: string } } | null = refundId
        ? await db.gatewayRefund.findFirst({ where: { OR: [{ providerRef: refundId }, ...(txRef ? [{ payment: { OR: [{ reference: txRef }, { providerRef: txRef }] } }] : [])] }, include: { payment: true } })
        : null;
      if (!refund) {
        const gp = await db.gatewayPayment.findFirst({
          where: txRef ? { OR: [{ reference: txRef }, { providerRef: txRef }] } : undefined,
          include: { refunds: true },
        });
        if (gp) {
          // A refund initiated from the Paystack dashboard — record it now.
          refund = await db.gatewayRefund.create({
            data: {
              gatewayPaymentId: gp.id,
              amount: Number(data.amount ?? gp.amount),
              status: 'pending',
              providerRef: refundId,
              note: 'Refund initiated at Paystack dashboard (detected via webhook).',
            },
            include: { payment: true },
          });
        }
      }
      if (!refund) {
        await audit({ action: 'payment.gateway.webhook_unknown_reference', meta: { event: type, refundId, txRef, ip: ip(req) } });
        return NextResponse.json({ ok: true, ignored: 'unknown-refund' }, { status: 200 });
      }

      const map: Record<string, string> = { 'refund.processed': 'processed', 'refund.pending': 'pending', 'refund.failed': 'failed' };
      const newStatus = map[type] ?? 'pending';
      // A refund is only ever marked processed when the PROVIDER confirms it.
      const updatedRefund = await db.gatewayRefund.update({
        where: { id: refund.id },
        data: {
          status: newStatus,
          providerStatus: String(data.status ?? newStatus),
          providerRef: refundId ?? refund.providerRef,
          confirmedAt: newStatus === 'processed' ? new Date() : null,
        },
      });
      if (newStatus === 'processed') {
        await db.gatewayPayment.update({ where: { id: refund.gatewayPaymentId }, data: { providerStatus: 'refund processed' } });
        await db.notification.create({
          data: {
            orgId: refund.payment.orgId, title: 'Gateway refund processed',
            body: `Paystack confirmed the refund of GH₵ ${(refund.amount / 100).toFixed(2)} on ${refund.payment.reference}. See Online Payments.`,
            type: 'INFO',
          },
        });
      }
      await audit({
        orgId: refund.payment.orgId, action: `payment.gateway.refund_${newStatus}`, entityType: 'GatewayRefund', entityId: refund.id,
        meta: { reference: refund.payment.reference, refundId, amount: refund.amount },
      });
      return NextResponse.json({ ok: true, refund: newStatus }, { status: 200 });
    }

    // Every other event type (transfer.*, subscription.*, customer.* …) is
    // acknowledged and ignored — this integration only charges & refunds.
    return NextResponse.json({ ok: true, ignored: type }, { status: 200 });
  } catch (err: any) {
    console.error('[paystack-webhook]', err?.message ?? err);
    // 500 makes Paystack retry — right answer for transient DB/provider issues.
    return NextResponse.json({ ok: false, error: { code: 'WEBHOOK_PROCESSING_FAILED', message: 'Could not process the event; it will be retried.' } }, { status: 500 });
  }
}
