// Repent Enterprise — integrations API: the credential hub (Task 71).
// GET  — rich, honest status: every provider, every field, its source
//        (dashboard / environment / missing), masked previews, precedence
//        explainer and live summary counts. Secrets never travel raw.
// POST — admin actions: save credentials (AES-256-GCM at rest, dashboard
//        precedence, per-field clear via empty string), clear a provider's
//        dashboard values entirely (falls back to environment variables), and
//        test a provider's connection with the strongest SAFE check that
//        exists (live verification for Paystack/SMTP/WhatsApp/Cloudinary/AI;
//        honestly-labelled format checks for Arkesel-shaped SMS and Blob).
// Every mutation is audited — WHICH fields changed, never the values.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import {
  describeIntegrationProviders,
  saveIntegrationCredentials,
  clearIntegrationCredentials,
  testIntegrationConnection,
  ensureIntegrationCredentials,
} from '@/lib/integrations-config';

export const GET = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  // Channel configuration from org settings (notifications config row) — kept
  // for the messaging/email channel switches surfaced in the module footer.
  const notifSetting = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'notifications' } } });
  let notifConfig: Record<string, unknown> = {};
  if (notifSetting) {
    try { notifConfig = JSON.parse(notifSetting.value); } catch { notifConfig = {}; }
  }

  const { providers, dashboardUpdatedAt, summary } = await describeIntegrationProviders(orgId);

  return {
    providers,
    dashboardUpdatedAt,
    summary,
    precedence: [
      { rank: 1, source: 'dashboard', label: 'Dashboard credentials', description: 'Saved here — encrypted (AES-256-GCM) in this organisation\u2019s settings. Always win.' },
      { rank: 2, source: 'environment', label: 'Environment variables', description: 'The deployment\u2019s hosting configuration. Used automatically when no dashboard value exists.' },
      { rank: 3, source: 'none', label: 'Unconfigured', description: 'No credential from either source — the integration reports NOT_CONFIGURED and never pretends to work.' },
    ],
    paystackWebhook: {
      path: '/api/payments/paystack/webhook',
      signature: 'x-paystack-signature (HMAC-SHA512 of the raw body, keyed with the webhook secret when set — otherwise the secret key)',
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
    note: 'Configure credentials here in the dashboard (encrypted at rest) or via environment variables — dashboard values take precedence, and both can live side by side.',
  };
});

const saveSchema = z.object({
  action: z.literal('save'),
  provider: z.string().min(1),
  values: z.record(z.string(), z.string()),
});

const clearSchema = z.object({
  action: z.literal('clear'),
  provider: z.string().min(1),
});

const testSchema = z.object({
  action: z.literal('test'),
  provider: z.string().min(1),
});

const bodySchema = z.discriminatedUnion('action', [saveSchema, clearSchema, testSchema]);

export const POST = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const body = validate(bodySchema, ctx.body);

  // Resolve the merged credential view first so tests verify exactly what the
  // running system sees (dashboard → environment).
  await ensureIntegrationCredentials(orgId);

  if (body.action === 'save') {
    const outcome = await saveIntegrationCredentials(orgId, body.provider, body.values);
    if (outcome.saved.length === 0 && outcome.cleared.length === 0) {
      throw new ApiError(400, 'NOTHING_TO_SAVE', 'No recognised fields were supplied.');
    }
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'integrations.credentials.save',
      entityType: 'integration',
      entityId: body.provider,
      meta: { saved: outcome.saved, cleared: outcome.cleared }, // never the values
    });
    // Re-describe so the response carries the freshest status (sources + masks).
    const { providers } = await describeIntegrationProviders(orgId);
    return {
      saved: outcome.saved,
      cleared: outcome.cleared,
      provider: providers.find((p) => p.key === body.provider) ?? null,
    };
  }

  if (body.action === 'clear') {
    await clearIntegrationCredentials(orgId, body.provider);
    await audit({
      orgId,
      userId: ctx.user.id,
      action: 'integrations.credentials.clear',
      entityType: 'integration',
      entityId: body.provider,
    });
    const { providers } = await describeIntegrationProviders(orgId);
    return {
      cleared: true,
      provider: providers.find((p) => p.key === body.provider) ?? null,
    };
  }

  // action === 'test'
  const result = await testIntegrationConnection(body.provider);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'integrations.connection.test',
    entityType: 'integration',
    entityId: body.provider,
    outcome: result.ok ? 'SUCCESS' : 'FAILURE',
    reason: result.ok ? undefined : result.message.slice(0, 300),
  });
  return { test: result };
});
