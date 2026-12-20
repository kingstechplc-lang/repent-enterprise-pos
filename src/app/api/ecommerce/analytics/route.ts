// Repent Enterprise — admin ANALYTICS API (e-commerce Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// GET (ecommerce.orders.view) /api/ecommerce/analytics — the read-only
// online-shop overview: all-time status/fulfilment split, the 30-day placed
// and completed revenue windows, top products by quantity and coupon usage.
// Server-computed from the same shopOrderTotal() source of truth as every
// other money surface — the client never computes a figure.
import { route } from '@/lib/api';
import { ecommerceAnalytics } from '@/lib/ecommerce/analytics';

export const GET = route({ permission: 'ecommerce.orders.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  return ecommerceAnalytics(orgId);
});
