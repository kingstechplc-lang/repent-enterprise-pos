// Repent Enterprise — cancel a gateway payment attempt (cashier gives up) and
// optionally void the unpaid pending sale. The sale NEVER completes on cancel:
// retry (a new attempt, new reference) stays possible until voided.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { GATEWAY_PENDING_STATUSES } from '@/lib/payments/gateway';

const schema = z.object({
  reference: z.string().optional(),
  saleId: z.string().optional(),
  voidSale: z.boolean().optional(),
});

export const POST = route({ permission: 'sales.create' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  const orgId = ctx.user.orgId!;
  if (!input.reference && !input.saleId) throw new ApiError(400, 'TARGET_REQUIRED', 'Provide the payment reference or the sale id.');

  let sale = input.saleId
    ? await db.sale.findFirst({ where: { id: input.saleId, orgId }, include: { gatewayPayments: true } })
    : null;

  // ---- Cancel one attempt by reference ----
  if (input.reference) {
    const gp = await db.gatewayPayment.findFirst({
      where: { reference: input.reference, OR: [{ orgId }, { sale: { orgId } }] },
      include: { sale: true, shopOrder: { select: { number: true } } },
    });
    if (!gp) throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment attempt not found.');
    if (GATEWAY_PENDING_STATUSES.includes(gp.status as any)) {
      // Only cancel while provably un-paid at the provider; a late charge.success
      // webhook / reconcile will surface any payment that sneaks in after.
      const claim = await db.gatewayPayment.updateMany({
        where: { id: gp.id, status: { in: [...GATEWAY_PENDING_STATUSES] } },
        data: { status: 'cancelled', failureReason: 'Cancelled at the till', verifySource: 'cashier', lastCheckedAt: new Date() },
      });
      if (claim.count > 0) {
        await audit({
          orgId, branchId: gp.branchId, userId: ctx.user.id,
          action: 'payment.gateway.cancelled', entityType: 'GatewayPayment', entityId: gp.id,
          // Stage 5: an attempt may collect for an online-shop order instead of
          // a POS sale — the audit names whichever it belongs to.
          meta: { reference: gp.reference, saleCode: gp.sale?.code, orderNumber: gp.shopOrder?.number, amount: gp.amount },
        });
      }
    }
    // Stage 5: shop-order attempts have no sale to resume — only POS attempts do.
    sale = sale ?? (gp.saleId ? await db.sale.findUnique({ where: { id: gp.saleId }, include: { gatewayPayments: true } }) : null);
  }

  // ---- Void the pending sale (no successful payment exists — safe) ----
  if (input.voidSale) {
    if (!sale) {
      // An online-shop attempt was passed without a POS sale (or the sale is
      // gone): voiding POS sales is not the shop-order workflow — online
      // orders are cancelled from Online Shop → Orders by staff with the
      // orders permission, which also releases their reservations safely.
      throw new ApiError(404, 'SALE_NOT_FOUND', 'No POS sale is attached to this attempt — online-shop orders are cancelled from Online Shop → Orders, which releases their reserved stock.');
    }
    if (sale.status === 'COMPLETED' || sale.status === 'PARTIALLY_RETURNED' || sale.status === 'RETURNED') {
      throw new ApiError(409, 'SALE_COMPLETED', `Sale ${sale.code} is already completed — it cannot be voided here. Use Returns & Exchanges.`);
    }
    if (sale.gatewayPayments.some((gp) => gp.status === 'successful')) {
      throw new ApiError(409, 'SALE_PAID', `Sale ${sale.code} has a verified online payment — void it from Online Payments (refund path) instead.`);
    }
    await db.gatewayPayment.updateMany({
      where: { saleId: sale.id, status: { in: [...GATEWAY_PENDING_STATUSES] } },
      data: { status: 'cancelled', failureReason: 'Sale voided', verifySource: 'cashier', lastCheckedAt: new Date() },
    });
    if (sale.status === 'PENDING_PAYMENT') {
      await db.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED' } });
      await audit({
        orgId, branchId: sale.branchId, userId: ctx.user.id,
        action: 'sale.voided_pending_payment', entityType: 'Sale', entityId: sale.id,
        meta: { code: sale.code, total: sale.total, reason: 'Gateway payment cancelled/voided from POS' },
      });
    }
  }

  return { ok: true };
});
