// Repent Enterprise — prepare a gateway sale: creates a PENDING_PAYMENT sale
// with authoritative server-side pricing (amount NEVER trusted from the browser).
// Stock is NOT deducted here — completion happens only after Paystack verifies
// the payment (src/lib/payments/gateway.ts).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, requireBranch, ApiError } from '@/lib/api';
import { preparePendingSale } from '@/lib/payments/gateway';

const schema = z.object({
  branchId: z.string().min(1),
  storefrontId: z.string().nullish(),
  registerSessionId: z.string().nullish(),
  clientRef: z.string().max(80).nullish(),
  customerId: z.string().nullish(),
  lines: z.array(z.object({
    productId: z.string(),
    variantId: z.string().nullish(),
    qty: z.number().int().positive().max(100000),
    discount: z.number().int().min(0).nullish(),
  })).min(1, 'Cart is empty'),
  orderDiscount: z.number().int().min(0).default(0),
  loyaltyRedeemPoints: z.number().int().min(0).nullish(),
  note: z.string().max(500).nullish(),
});

export const POST = route({ permission: 'sales.create' }, async (ctx) => {
  const input = validate(schema, ctx.body);
  if (input.loyaltyRedeemPoints && input.loyaltyRedeemPoints > 0) {
    throw new ApiError(400, 'LOYALTY_REDEEM_NOT_SUPPORTED', 'Loyalty redemption is not available on gateway-paid sales. Redeem points on a cash/card sale, or pay the full total online.');
  }
  const branchId = requireBranch(ctx.user, input.branchId);
  const { sale, replayed } = await preparePendingSale(
    {
      branchId,
      storefrontId: input.storefrontId ?? null,
      registerSessionId: input.registerSessionId ?? null,
      clientRef: input.clientRef ?? null,
      customerId: input.customerId ?? null,
      lines: input.lines,
      orderDiscount: input.orderDiscount,
      note: input.note ?? null,
    },
    ctx.user,
  );
  return {
    replayed,
    saleId: sale.id,
    saleCode: sale.code,
    total: sale.total,
    status: sale.status,
  };
});
