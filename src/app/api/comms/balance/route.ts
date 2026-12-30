// Repent Enterprise — provider status + balance (Task 81): Arkesel balance
// probe (a zero-cost GET that proves the API key), SMTP config status and the
// webhook arm state — the Integration health strip on the dashboard.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { smsConfigured, smsSenderId, smsMissingVars } from '@/lib/sms';
import { smtpConfigured, smtpFromAddress } from '@/lib/email';
import { arkeselBalance, arkeselSandbox, arkeselWebhookSecret } from '@/lib/comms/arkesel';

export const dynamic = 'force-dynamic';

export const GET = route({ permission: 'communication.view' }, async () => {
  const [balance] = await Promise.all([
    smsConfigured() ? arkeselBalance() : Promise.resolve({ smsBalance: null, mainBalance: null, raw: '', error: 'NOT_CONFIGURED' as const }),
  ]);
  return {
    sms: {
      configured: smsConfigured(),
      senderId: smsConfigured() ? smsSenderId() : null,
      missingVars: smsMissingVars(),
      sandbox: arkeselSandbox(),
      balance: {
        sms: balance.smsBalance,
        main: balance.mainBalance,
        error: balance.error ?? null,
      },
      webhook: {
        secretConfigured: arkeselWebhookSecret() !== null,
        note: arkeselWebhookSecret()
          ? 'Signed Arkesel delivery callbacks are verified and processed at /api/webhooks/arkesel.'
          : 'Delivery callbacks are accepted only after ARKESEL_WEBHOOK_SECRET is set (generate the secret on the Arkesel dashboard). Polling reconciles deliveries in the meantime.',
      },
    },
    email: {
      configured: smtpConfigured(),
      host: smtpConfigured() ? process.env.SMTP_HOST?.trim() ?? null : null,
      from: smtpConfigured() ? smtpFromAddress() : null,
      fromName: process.env.SMTP_FROM_NAME?.trim() || null,
      replyTo: process.env.SMTP_REPLY_TO?.trim() || null,
      requiredVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'],
      missingVars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'].filter((v) => !(process.env[v] && process.env[v].trim() !== '')),
      deliveryTracking: 'accepted-only', // honest: plain SMTP has no DLR
    },
  };
});
