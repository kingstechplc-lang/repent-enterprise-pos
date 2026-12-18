// Repent Enterprise — PUBLIC shop config (no auth, rate-limited).
// Reports whether the online shop is open and the storefront-safe public
// branding of the organisation. Never exposes settings, staff or internals.
// Developed and Powered by KINGTECH PLC.
import { route } from '@/lib/api';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';

export const GET = route({ public: true, rateLimit: 'public.shop.read' }, async () => {
  const org = await resolvePublicOrg();
  if (!org) {
    // No organisation exists — the honest state is a closed shop, not an error.
    return { enabled: false, org: null, currency: 'GHS', currencySymbol: 'GH₵' };
  }
  const config = await getShopConfig(org.id);
  return {
    enabled: config.enabled,
    org: { name: org.name, phone: org.phone, address: org.address, email: org.email },
    currency: org.currency,
    currencySymbol: org.currencySymbol,
  };
});
