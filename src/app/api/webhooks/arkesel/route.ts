// Repent Enterprise — Arkesel delivery webhook (Task 81): the PUSH half of
// SMS delivery tracking. Developed and Powered by KINGSTECH PLC.
//
// Per the official spec: Arkesel signs each callback with
//   X-Arkesel-Webhook-Timestamp (unix seconds — reject >5 min old)
//   X-Arkesel-Webhook-Signature (v1=<hex> HMAC-SHA256 of
//      `${timestamp}.${canonicalJson(sortedQueryParams)}`, comma-separated
//      during secret rotation)
//   X-Arkesel-Webhook-Id      (uuid — the idempotency key)
// The callback parameters arrive as QUERY parameters (the spec models it as a
// GET; we also accept POSTs defensively and read their query the same way).
//
// SECURITY (honest boundary): with no ARKESEL_WEBHOOK_SECRET configured the
// route answers 503 and processes NOTHING — an unverified callback is an
// attack surface. Message-report POLLING (the cron reconcile) is the
// credential-free fallback. Duplicate callback ids are stored once
// (CommunicationDeliveryEvent.dedupKey) and re-deliveries answer 200 OK.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { audit } from '@/lib/api';
import { arkeselWebhookSecret, verifyArkeselCallback, normalizeDeliveryStatus } from '@/lib/comms/arkesel';

export const dynamic = 'force-dynamic';

function paramsFromRequest(req: NextRequest): Record<string, string> {
  const out: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((v, k) => {
    if (typeof k === 'string' && typeof v === 'string' && k.length > 0 && k.length <= 80) out[k] = v.slice(0, 500);
  });
  return out;
}

async function handle(req: NextRequest): Promise<Response> {
  const secret = arkeselWebhookSecret();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: { code: 'NOT_CONFIGURED', message: 'ARKESEL_WEBHOOK_SECRET is not set — callbacks are not processed. Generate a webhook secret on the Arkesel dashboard (GET /api/v2/webhooks/secret) and set it in the environment/Integrations, then redeploy.' } },
      { status: 503 },
    );
  }
  const timestamp = req.headers.get('x-arkesel-webhook-timestamp') ?? '';
  const signature = req.headers.get('x-arkesel-webhook-signature') ?? '';
  const callbackId = req.headers.get('x-arkesel-webhook-id') ?? '';
  const params = paramsFromRequest(req);

  if (!timestamp || !signature || !verifyArkeselCallback({ payload: params, timestampHeader: timestamp, signatureHeader: signature, secret })) {
    return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Invalid or missing signature.' } }, { status: 401 });
  }

  // The message reference the event describes (defensive key matching — the
  // docs do not pin a single parameter name).
  const messageRef = params.id ?? params.msg_id ?? params.message_id ?? params.messageId ?? null;
  const statusRaw = params.status ?? params.sms_status ?? params.state ?? null;

  // Idempotency: one CommunicationDeliveryEvent per callback id, ever.
  const dedupKey = callbackId ? `arkesel:webhook:${callbackId}` : `arkesel:webhook:unsigned:${timestamp}:${messageRef ?? 'none'}`;
  const existing = await db.communicationDeliveryEvent.findUnique({ where: { dedupKey }, select: { id: true } });
  if (existing) {
    return NextResponse.json({ ok: true, data: { duplicate: true } });
  }

  let orgId: string | null = null;
  if (messageRef) {
    const row = await db.smsMessage.findFirst({ where: { providerRef: messageRef }, select: { id: true, orgId: true, notificationId: true, campaignId: true } });
    if (row) {
      const verdict = normalizeDeliveryStatus(statusRaw);
      if (verdict === 'DELIVERED') {
        await db.smsMessage.update({ where: { id: row.id }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
        if (row.notificationId) await db.notification.update({ where: { id: row.notificationId }, data: { smsStatus: 'DELIVERED' } }).catch(() => undefined);
      } else if (verdict === 'FAILED') {
        await db.smsMessage.update({ where: { id: row.id }, data: { status: 'FAILED', error: `Delivery report: ${String(statusRaw ?? 'FAILED').slice(0, 80)}` } });
        if (row.notificationId) await db.notification.update({ where: { id: row.notificationId }, data: { smsStatus: 'FAILED' } }).catch(() => undefined);
        if (row.campaignId) {
          // Late failure after SENT — move the count from sent to failed.
          await db.campaign.update({ where: { id: row.campaignId }, data: { sentCount: { decrement: 1 }, failedCount: { increment: 1 } } }).catch(() => undefined);
        }
      } else {
        // Intermediate statuses (e.g. SENT/ENROUTE) — ledger only, the row
        // stays as it is until a terminal report arrives.
      }
      orgId = row.orgId;
    }
  }

  await db.communicationDeliveryEvent.create({
    data: {
      orgId,
      channel: 'SMS',
      provider: 'ARKESEL',
      dedupKey,
      messageRef,
      status: statusRaw,
      payload: JSON.stringify(params).slice(0, 8000),
      processedAt: new Date(),
    },
  }).catch(() => undefined); // a concurrent twin may have won the unique key

  await audit({
    orgId,
    action: 'comms.webhook.arkesel',
    entityType: 'SmsMessage',
    entityId: messageRef,
    outcome: 'SUCCESS',
    meta: { status: statusRaw, callbackId: callbackId || null, matched: Boolean(messageRef && orgId) },
  });

  return NextResponse.json({ ok: true, data: { processed: true } });
}

export const GET = handle;
export const POST = handle;
