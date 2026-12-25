// Repent Enterprise — PUBLIC shop config (no auth, rate-limited).
// Reports whether the online shop is open and the storefront-safe public
// branding of the organisation. Never exposes settings, staff or internals.
// Task 74: the onlinePayments flag loads the dashboard-stored gateway
// credentials first — the authenticated route() wrapper does not run on this
// PUBLIC route, so without the explicit load the flag depended on whether
// this lambda instance had ever served authenticated traffic that patched
// process.env (cold instances honestly-but-wrongly reported false).
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { paystackConfigured } from '@/lib/paystack';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';

export const GET = route({ public: true, rateLimit: 'public.shop.read' }, async () => {
  const org = await resolvePublicOrg();
  if (!org) {
    // No organisation exists — the honest state is a closed shop, not an error.
    return { enabled: false, org: null, currency: 'GHS', currencySymbol: 'GH₵', onlinePayments: false };
  }
  const config = await getShopConfig(org.id);
  // Task 74 — merged credential view before the honest flag (cached per TTL).
  await ensureIntegrationCredentials(org.id);
  return {
    enabled: config.enabled,
    org: { name: org.name, phone: org.phone, address: org.address, email: org.email },
    currency: org.currency,
    currencySymbol: org.currencySymbol,
    // Stage 5: honest flag — online payment is offered ONLY when the gateway
    // is actually configured (never a dead option at checkout).
    onlinePayments: paystackConfigured(),
    // Stage 7: the reviews master switch (admin-managed) — the PDP renders
    // its review section + form only when this is on.
    reviewsEnabled: config.enabled && config.reviewsEnabled,
  };
});
