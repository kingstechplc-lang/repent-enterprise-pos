// Repent Enterprise — Paystack configuration status (safe for the frontend).
// Reports whether the gateway is configured and the MoMo networks to offer.
// NEVER exposes the secret key or webhook secret.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { paystackConfigured, MOMO_PROVIDERS, type MomoProvider } from '@/lib/paystack';

export const GET = route({ permission: 'pos.access' }, async () => {
  const configured = paystackConfigured();
  return {
    provider: 'paystack',
    configured,
    currency: 'GHS',
    publicKey: configured ? (process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY?.trim() || null) : null,
    channels: [
      { key: 'mobile_money', label: 'Mobile Money' },
      { key: 'checkout', label: 'Card / Bank (hosted checkout)' },
    ],
    momoProviders: (Object.keys(MOMO_PROVIDERS) as MomoProvider[]).map((code) => ({
      code,
      label: MOMO_PROVIDERS[code].label,
      prefixes: MOMO_PROVIDERS[code].prefixes,
    })),
    note: configured
      ? 'Gateway-verified online payments are enabled at this terminal.'
      : 'Paystack is not configured on this deployment — online card & mobile money payments are unavailable. Cash, and manually-recorded MoMo, card and bank payments continue to work as before.',
  };
});
