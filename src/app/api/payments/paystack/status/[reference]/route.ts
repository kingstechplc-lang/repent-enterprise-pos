// Repent Enterprise — payment status: server-side verification & state sync.
// Used by the POS while waiting for MoMo approval, and by the hosted-checkout
// redirect return. NEVER completes a sale without verifying with Paystack.
// Developed and Powered by KINGSTECH PLC.
import { route, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { syncGatewayPayment, GATEWAY_PENDING_STATUSES, momoProviderLabel } from '@/lib/payments/gateway';

export const GET = route({ permission: 'sales.create' }, async (ctx) => {
  const reference = ctx.params.reference;
  const orgId = ctx.user.orgId!;
  const gp = await db.gatewayPayment.findFirst({
    where: { reference, OR: [{ orgId }, { sale: { orgId } }] },
    include: { sale: { include: { lines: true, payments: true, branch: true, storefront: { select: { name: true, code: true } }, customer: true, user: { select: { name: true } } } } },
  });
  if (!gp) throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment attempt not found.');

  // Poll throttling: don't hammer Paystack more than once every 5 seconds.
  const fresh = gp.lastCheckedAt && Date.now() - gp.lastCheckedAt.getTime() < 5000;
  if (GATEWAY_PENDING_STATUSES.includes(gp.status as any) && !fresh) {
    const outcome = await syncGatewayPayment(gp, (ctx.searchParams.get('source') === 'redirect' ? 'redirect' : 'poll'));
    gp.status = outcome.status;
  }

  const reloaded = await db.gatewayPayment.findUnique({
    where: { id: gp.id },
    include: { sale: { include: { lines: true, payments: true, branch: true, storefront: { select: { name: true, code: true } }, customer: true, user: { select: { name: true } } } } },
  });
  const sale = reloaded?.sale;
  const org = await db.organization.findUnique({ where: { id: gp.orgId }, select: { name: true, receiptFooter: true, currencySymbol: true, taxInclusive: true } });
  const queued = sale ? await db.receiptQueueItem.findUnique({ where: { saleId: sale.id } }) : null;

  return {
    reference: reloaded!.reference,
    status: reloaded!.status,
    providerStatus: reloaded!.providerStatus,
    failureReason: reloaded!.failureReason,
    displayText: reloaded!.displayText,
    channel: reloaded!.channel,
    momoProvider: reloaded!.momoProvider ? momoProviderLabel(reloaded!.momoProvider) : null,
    customerPhone: reloaded!.customerPhone,
    amount: reloaded!.amount,
    expiresAt: reloaded!.expiresAt,
    verifiedAt: reloaded!.verifiedAt,
    verifySource: reloaded!.verifySource,
    queuedForCentralPrinting: !!queued,
    // A completed gateway sale returns the full receipt payload (same shape as
    // the checkout response) so the POS can show and print the receipt.
    sale: sale && sale.status === 'COMPLETED'
      ? {
          ...sale,
          org,
          pointsEarned: sale.loyaltyPointsEarned ?? 0,
        }
      : null,
    saleStatus: sale?.status ?? null,
    saleCode: sale?.code ?? null,
  };
});
