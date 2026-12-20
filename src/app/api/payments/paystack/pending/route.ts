// Repent Enterprise — pending gateway sales for the POS "resume" tray: unpaid
// PENDING_PAYMENT sales at this cashier's branch with their latest attempt.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';
import { momoProviderLabel } from '@/lib/payments/gateway';

export const GET = route({ permission: 'sales.create' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  // Branch scope: branch-restricted users see their branch only.
  const branchId = ctx.user.branchId ?? ctx.searchParams.get('branchId') ?? undefined;

  const sales = await db.sale.findMany({
    where: {
      orgId,
      status: 'PENDING_PAYMENT',
      ...(branchId ? { branchId } : {}),
      channel: 'RETAIL',
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: {
      gatewayPayments: { orderBy: { createdAt: 'desc' }, take: 3 },
      lines: { select: { qty: true } },
      user: { select: { name: true } },
      storefront: { select: { name: true } },
    },
  });

  return {
    items: sales.map((s) => {
      const latest = s.gatewayPayments[0] ?? null;
      return {
        saleId: s.id,
        code: s.code,
        total: s.total,
        createdAt: s.createdAt,
        cashier: s.user.name,
        storefrontName: s.storefront?.name ?? null,
        itemCount: s.lines.reduce((acc, l) => acc + l.qty, 0),
        latestAttempt: latest ? {
          reference: latest.reference,
          status: latest.status,
          channel: latest.channel,
          momoProvider: latest.momoProvider ? momoProviderLabel(latest.momoProvider) : null,
          phone: latest.customerPhone,
          expiresAt: latest.expiresAt,
          failureReason: latest.failureReason,
        } : null,
        attempts: s.gatewayPayments.length,
      };
    }),
  };
});
