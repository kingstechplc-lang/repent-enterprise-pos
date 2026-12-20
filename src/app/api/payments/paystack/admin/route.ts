// Repent Enterprise — Online Payments administration: every gateway attempt
// with its reference, method, amount, status, verification source, refund
// state and reconciliation counters. Read-only here; mutations live in the
// reconcile and refund routes (both audited).
// Developed and Powered by KINGSTECH PLC.
import { Prisma } from '@prisma/client';
import { route, pagination, listResponse, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { syncGatewayPayment, momoProviderLabel, GATEWAY_PENDING_STATUSES } from '@/lib/payments/gateway';
import { paystackConfigured, checkRefund } from '@/lib/paystack';

const STATUSES = ['pending', 'processing', 'successful', 'failed', 'cancelled', 'expired', 'reversed'] as const;

export const GET = route({ permission: 'payments.gateway.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 25);
  const q = sp.get('q')?.trim() ?? '';
  const status = sp.get('status')?.trim() ?? '';
  const from = sp.get('dateFrom') ? new Date(`${sp.get('dateFrom')}T00:00:00`) : null;
  const to = sp.get('dateTo') ? new Date(`${sp.get('dateTo')}T23:59:59.999`) : null;

  const where: Prisma.GatewayPaymentWhereInput = {
    orgId,
    ...(status && (STATUSES as readonly string[]).includes(status) ? { status } : {}),
    ...(q ? {
      OR: [
        { reference: { contains: q, mode: 'insensitive' } },
        { sale: { code: { contains: q, mode: 'insensitive' } } },
        // Stage 5: online-shop attempts are searchable by their order number.
        { shopOrder: { number: { contains: q, mode: 'insensitive' } } },
        { customerPhone: { contains: q } },
      ],
    } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  const [rows, total, statusAgg, amountAgg] = await Promise.all([
    db.gatewayPayment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take, skip,
      include: {
        sale: { select: { id: true, code: true, status: true, createdAt: true, customer: { select: { name: true } }, user: { select: { name: true } }, branch: { select: { name: true } } } },
        shopOrder: { select: { number: true, status: true, customerName: true, fulfilment: true } },
        refunds: { orderBy: { createdAt: 'desc' } },
      },
    }),
    db.gatewayPayment.count({ where }),
    db.gatewayPayment.groupBy({ by: ['status'], where: { orgId }, _count: true, _sum: { amount: true } }),
    db.gatewayPayment.aggregate({ where: { orgId, status: 'successful' }, _sum: { amount: true }, _count: true }),
  ]);

  const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
  const todayAgg = await db.gatewayPayment.aggregate({ where: { orgId, status: 'successful', paidAt: { gte: startOfDay } }, _sum: { amount: true }, _count: true });

  const list = listResponse(
    rows.map((gp) => ({
      id: gp.id,
      reference: gp.reference,
      provider: gp.provider,
      mode: gp.mode,
      channel: gp.channel,
      momoProvider: gp.momoProvider ? momoProviderLabel(gp.momoProvider) : null,
      customerPhone: gp.customerPhone,
      amount: gp.amount,
      currency: gp.currency,
      status: gp.status,
      providerStatus: gp.providerStatus,
      failureReason: gp.failureReason,
      displayText: gp.displayText,
      createdAt: gp.createdAt,
      expiresAt: gp.expiresAt,
      paidAt: gp.paidAt,
      verifiedAt: gp.verifiedAt,
      verifySource: gp.verifySource,
      lastCheckedAt: gp.lastCheckedAt,
      webhookCount: gp.webhookCount,
      duplicateEvents: gp.duplicateEvents,
      rawSnapshot: gp.rawSnapshot,
      sale: gp.sale ? {
        id: gp.sale.id, code: gp.sale.code, status: gp.sale.status,
        customer: gp.sale.customer?.name ?? null, cashier: gp.sale.user.name, branch: gp.sale.branch.name,
      } : null,
      // Stage 5: the online-shop order this attempt collects for (when it is not a POS sale).
      shopOrder: gp.shopOrder ? {
        number: gp.shopOrder.number, status: gp.shopOrder.status,
        customer: gp.shopOrder.customerName, fulfilment: gp.shopOrder.fulfilment,
      } : null,
      refunds: gp.refunds.map((r) => ({
        id: r.id, amount: r.amount, status: r.status, providerRef: r.providerRef,
        note: r.note, confirmedAt: r.confirmedAt, createdAt: r.createdAt,
      })),
    })),
    total,
    page,
    pageSize,
  );
  return {
    ...list,
    summary: {
      configured: paystackConfigured(),
      byStatus: Object.fromEntries(statusAgg.map((s) => [s.status, { count: s._count, amount: s._sum.amount ?? 0 }])),
      successfulTotal: amountAgg._sum.amount ?? 0,
      successfulCount: amountAgg._count,
      todaySuccessfulTotal: todayAgg._sum.amount ?? 0,
      todaySuccessfulCount: todayAgg._count,
      webhookUrl: '/api/payments/paystack/webhook',
    },
  };
});

// Single payment re-verification (admin "Check with Paystack" action).
export const POST = route({ permission: 'payments.gateway.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const reference = String(ctx.body?.reference ?? '');
  if (!reference) throw new ApiError(400, 'REFERENCE_REQUIRED', 'Provide the payment reference to re-verify.');
  const gp = await db.gatewayPayment.findFirst({ where: { reference, orgId } });
  if (!gp) throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment attempt not found.');

  if (GATEWAY_PENDING_STATUSES.includes(gp.status as any)) {
    const outcome = await syncGatewayPayment(gp, 'admin');
    await audit({
      orgId, userId: ctx.user.id, action: 'payment.gateway.admin_reverified', entityType: 'GatewayPayment', entityId: gp.id,
      meta: { reference, result: outcome.status },
    });
  }
  // Also refresh any pending refund's provider status.
  const refunds = await db.gatewayRefund.findMany({ where: { gatewayPaymentId: gp.id, status: 'pending' } });
  for (const r of refunds) {
    const live = r.providerRef ? await checkRefund(r.providerRef) : null;
    if (live && live.status !== 'pending') {
      await db.gatewayRefund.update({
        where: { id: r.id },
        data: { status: live.status === 'processed' ? 'processed' : live.status === 'abandoned' ? 'abandoned' : 'failed', providerStatus: live.status, confirmedAt: live.status === 'processed' ? new Date() : null },
      });
    }
  }
  const fresh = await db.gatewayPayment.findUnique({ where: { id: gp.id }, include: { refunds: true, sale: { select: { code: true, status: true } } } });
  return { payment: fresh };
});
