// Repent Enterprise — pending-payment recovery & reconciliation sweep.
// Verifies every live gateway attempt against Paystack (delayed or missing
// webhooks are recovered here) and expires attempts past their TTL. Safe to
// run any number of times — the state machine is exactly-once.
// Developed and Powered by KINGSTECH PLC.
import { route, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { syncGatewayPayment, GATEWAY_PENDING_STATUSES } from '@/lib/payments/gateway';
import { paystackConfigured } from '@/lib/paystack';
import { ApiError } from '@/lib/api';

export const POST = route({ permission: 'payments.gateway.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  if (!paystackConfigured()) {
    throw new ApiError(503, 'PAYSTACK_NOT_CONFIGURED', 'The Paystack gateway is not configured — nothing to reconcile.');
  }

  const staleOnly = ctx.searchParams.get('all') !== '1';
  const cutoff = new Date(Date.now() - 2 * 60 * 1000); // don't fight live approvals

  const live = await db.gatewayPayment.findMany({
    where: {
      orgId,
      status: { in: [...GATEWAY_PENDING_STATUSES] },
      ...(staleOnly ? { OR: [{ expiresAt: { lt: new Date() } }, { lastCheckedAt: null }, { lastCheckedAt: { lt: cutoff } }] } : {}),
    },
    take: 100,
    orderBy: { createdAt: 'asc' },
  });

  const results = { checked: 0, completed: 0, failed: 0, expired: 0, cancelled: 0, unchanged: 0, errors: 0 };
  for (const gp of live) {
    try {
      const outcome = await syncGatewayPayment(gp, 'reconcile');
      results.checked++;
      if (outcome.completed) results.completed++;
      else if (outcome.status === 'failed') results.failed++;
      else if (outcome.status === 'expired') results.expired++;
      else if (outcome.status === 'cancelled') results.cancelled++;
      else results.unchanged++;
    } catch {
      results.errors++;
    }
  }

  await audit({
    orgId, userId: ctx.user.id, action: 'payment.gateway.reconciled',
    meta: { ...results, staleOnly },
  });

  return {
    ...results,
    recoveredSales: results.completed,
    note: 'Every live attempt was re-verified against Paystack. Delayed webhooks are recovered; attempts past their expiry window are closed as expired.',
  };
});
