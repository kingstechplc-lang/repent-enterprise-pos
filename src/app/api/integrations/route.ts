// Repent Enterprise — integration status: an HONEST boundary report.
// No provider credentials exist in this deployment, so every credential-based
// integration reports NOT_CONFIGURED with its required environment variables.
// The adapter boundary is implemented; no live calls are made until credentials
// are provided and verified. Accounting export needs no credentials — CSV
// exports already ship via the Reports module.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

type ProviderStatus = {
  key: string;
  name: string;
  purpose: string;
  status: 'NOT_CONFIGURED' | 'CONFIGURED';
  configured: boolean;
  requiredVars: string[];
  missingVars: string[];
};

function providerStatus(key: string, name: string, purpose: string, requiredVars: string[]): ProviderStatus {
  const missingVars = requiredVars.filter((v) => !(process.env[v] && process.env[v]!.trim() !== ''));
  return {
    key,
    name,
    purpose,
    status: missingVars.length === 0 ? 'CONFIGURED' : 'NOT_CONFIGURED',
    configured: missingVars.length === 0,
    requiredVars,
    missingVars,
  };
}

export const GET = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  // Channel configuration from org settings (notifications config row).
  const notifSetting = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'notifications' } } });
  let notifConfig: Record<string, unknown> = {};
  if (notifSetting) {
    try { notifConfig = JSON.parse(notifSetting.value); } catch { notifConfig = {}; }
  }

  const providers: ProviderStatus[] = [
    providerStatus(
      'paystack',
      'Paystack (Online Card & Mobile Money)',
      'Gateway-verified MTN MoMo, Telecel Cash, AirtelTigo Money and card checkout at the POS (GHS).',
      ['PAYSTACK_SECRET_KEY', 'NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY'],
    ),
    providerStatus(
      'sms',
      'SMS Notifications',
      'Transaction alerts and customer messaging.',
      ['SMS_API_KEY', 'SMS_SENDER_ID'],
    ),
    providerStatus(
      'whatsapp',
      'WhatsApp Business',
      'Digital receipts and customer engagement over WhatsApp.',
      ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID'],
    ),
    providerStatus(
      'email',
      'Email (SMTP)',
      'Email delivery for reports and digital receipts.',
      ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'],
    ),
  ];

  return {
    providers,
    paystackWebhook: {
      path: '/api/payments/paystack/webhook',
      signature: 'x-paystack-signature (HMAC-SHA512 of the raw body, keyed with PAYSTACK_WEBHOOK_SECRET when set — otherwise the secret key)',
      registered: false, // flip when the live webhook is confirmed reachable
    },
    accountingExport: {
      key: 'accounting_export',
      name: 'Accounting Data Export (CSV)',
      purpose: 'Export sales, inventory and financial data for your accountant.',
      status: 'AVAILABLE',
      configured: true,
      requiredVars: [] as string[],
      missingVars: [] as string[],
      note: 'CSV exports are available now from the Reports module (Reports & Analytics → Export CSV). No credentials required.',
    },
    channels: {
      smsProvider: notifConfig.smsProvider ?? null,
      whatsappProvider: notifConfig.whatsappProvider ?? null,
      emailProvider: notifConfig.emailProvider ?? null,
      digitalReceiptsEnabled: notifConfig.digitalReceiptsEnabled === true,
    },
    note: 'Configure provider credentials via environment variables to enable. The adapter boundary is implemented; no live calls are made until credentials are verified.',
  };
});
