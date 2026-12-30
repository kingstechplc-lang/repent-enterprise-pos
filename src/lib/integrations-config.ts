// Repent Enterprise — integration credential store: the dashboard-side
// credential layer. Developed and Powered by KINGSTECH PLC.
//
// WHAT THIS SOLVES (owner request): the admin must be able to configure
// provider credentials DIRECTLY IN THE APP — without editing environment
// variables on the hosting platform — while environment variables remain
// fully supported.
//
// RESOLUTION ORDER (binding contract, mirrored in the UI):
//   1. Dashboard credentials  — saved by the admin in Integrations, stored
//      AES-256-GCM-ENCRYPTED in the org's `integrations.credentials` Setting
//      row. These take PRECEDENCE (the admin's most recent intent wins).
//   2. Environment variables  — the deployment's env config, unchanged.
//   3. Unconfigured           — the honest NOT_CONFIGURED every adapter
//      boundary already reports.
//
// HOW IT REACHES EXISTING CODE WITHOUT A REFACTOR: every existing credential
// gate (paystackSecret(), smsConfigured(), smtpConfigured(), the Cloudinary /
// Blob isConfigured()s, the Z.ai env reads) reads process.env. The shared API
// route() wrapper (src/lib/api.ts) awaits ensureIntegrationCredentials() before
// every authenticated handler, which patches dashboard values into
// process.env for this server instance — so ~25 call sites across payments,
// notifications, ecommerce and images see the merged view with ZERO changes.
// Public routes that use credentials without a signed-in user (the Paystack
// webhook, the cron digest) call the loader explicitly.
//
// SECURITY:
//   - Secrets NEVER travel to the frontend: the status API returns a source
//     label + masked preview only (non-secret values like a sender ID are
//     shown in full — they are not credentials).
//   - At rest: AES-256-GCM, key = INTEGRATION_ENC_KEY (64 hex chars) when the
//     operator supplies it; otherwise a random key generated once and kept in
//     the org's `integrations.enc-key` Setting row. The persisted key means a
//     full-DB compromise can decrypt — that trade-off is accepted and
//     documented: it protects secrets from sitting in PLAINTEXT in database
//     dumps, exports and logs, which is the realistic threat for this system.
//   - In transit: values are POSTed over the authenticated session and never
//     logged; the audit row records WHICH fields changed, never the values.
//   - In memory: the decrypted map lives in a per-instance module cache with a
//     short TTL so credential edits converge quickly across lambdas.
//
// MULTI-TENANCY NOTE (honest): Setting rows are per-org. The route() wrapper
// always loads the signed-in org's credentials. The no-org variant (webhook /
// cron) takes the MOST RECENTLY UPDATED credentials row — correct for the
// single-org deployments this product ships as; a multi-org host must route
// webhooks per org (documented, not silently faked).
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { db } from '@/lib/db';

// ---------------------------------------------------------------------------
// Registry — every credential-backed provider in the system, one source of
// truth for the status API, the credential forms and the connection tests.
// ---------------------------------------------------------------------------

export type ProviderCategory = 'payments' | 'messaging' | 'email' | 'media' | 'ai';

export type IntegrationField = {
  /** field id inside the provider (e.g. 'secretKey') */
  key: string;
  label: string;
  /** the EXACT environment variable this field maps to (fallback + injection target) */
  envVar: string;
  required: boolean;
  secret: boolean;
  placeholder?: string;
  help?: string;
  /** render a textarea instead of a one-line input (e.g. config JSON) */
  multiline?: boolean;
};

export type IntegrationProviderDef = {
  key: string;
  name: string;
  category: ProviderCategory;
  purpose: string;
  fields: IntegrationField[];
  /** 'live' = a safe real verification exists; 'format' = shape check only */
  testKind: 'live' | 'format';
  testNote?: string;
  docsUrl?: string;
  /** when set, replaces the default "all required fields resolved" rule */
  isConfigured?: (get: (envVar: string) => string | undefined) => boolean;
  /** hint shown in the UI when required-ness is custom (e.g. any-of) */
  requiredHint?: string;
};

export const INTEGRATION_PROVIDERS: IntegrationProviderDef[] = [
  {
    key: 'paystack',
    name: 'Paystack Gateway',
    category: 'payments',
    purpose: 'Gateway-verified MTN MoMo, Telecel Cash, AirtelTigo Money and card checkout at the POS and online shop (GHS).',
    docsUrl: 'https://paystack.com/docs',
    testKind: 'live',
    fields: [
      { key: 'secretKey', label: 'Secret key', envVar: 'PAYSTACK_SECRET_KEY', required: true, secret: true, placeholder: 'sk_live_… or sk_test_…', help: 'Settings → API Keys & Webhooks in your Paystack dashboard.' },
      { key: 'publicKey', label: 'Public key', envVar: 'NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY', required: true, secret: false, placeholder: 'pk_live_… or pk_test_…' },
      { key: 'webhookSecret', label: 'Webhook secret', envVar: 'PAYSTACK_WEBHOOK_SECRET', required: false, secret: true, placeholder: 'whsec_… (optional — Paystack signs webhooks with the secret key by default)' },
    ],
  },
  {
    key: 'sms',
    name: 'SMS Gateway (Arkesel)',
    category: 'messaging',
    purpose: 'Customer receipts, order updates, reminders, campaigns and staff alerts over Ghana bulk-SMS (the official Arkesel v2 API — send, balance, delivery reports, OTP).',
    docsUrl: 'https://developers.arkesel.com',
    testKind: 'live',
    testNote: 'The Test button runs the zero-cost Arkesel balance probe — it proves the API key without sending an SMS. Use Test delivery in Communication for a real end-to-end send.',
    fields: [
      { key: 'apiKey', label: 'API key', envVar: 'SMS_API_KEY', required: true, secret: true, placeholder: 'Your Arkesel API key', help: 'Arkesel Dashboard → SMS API → generate. REPENT ENTERPRISE owns this account and its credits.' },
      { key: 'senderId', label: 'Sender ID', envVar: 'SMS_SENDER_ID', required: true, secret: false, placeholder: 'e.g. REPENT', help: 'The approved sender name customers see. Change it any time after provider approval.' },
      { key: 'endpoint', label: 'API endpoint', envVar: 'SMS_API_URL', required: false, secret: false, placeholder: 'https://sms.arkesel.com (default)', help: 'Optional override — the full send-endpoint URL for Arkesel-shaped proxies.' },
      { key: 'sandbox', label: 'Sandbox mode', envVar: 'SMS_SANDBOX', required: false, secret: false, placeholder: 'true / false (default)', help: 'true = Arkesel accepts messages but does NOT deliver them and never burns credit — safe testing before the account is funded.' },
      { key: 'webhookSecret', label: 'Delivery-callback secret', envVar: 'ARKESEL_WEBHOOK_SECRET', required: false, secret: true, placeholder: 'from GET /api/v2/webhooks/secret', help: 'Generate the secret on the Arkesel dashboard; callbacks are then verified and processed at /api/webhooks/arkesel. Without it, deliveries are still reconciled by the daily report poll.' },
    ],
  },
  {
    key: 'whatsapp',
    name: 'WhatsApp Business (Cloud API)',
    category: 'messaging',
    purpose: 'Digital receipts and customer engagement over WhatsApp via the Meta Cloud API.',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
    testKind: 'live',
    fields: [
      { key: 'token', label: 'Access token', envVar: 'WHATSAPP_TOKEN', required: true, secret: true, placeholder: 'EAAG… permanent access token' },
      { key: 'phoneId', label: 'Phone number ID', envVar: 'WHATSAPP_PHONE_ID', required: true, secret: false, placeholder: 'Meta → WhatsApp → API Setup' },
    ],
  },
  {
    key: 'email',
    name: 'Email (SMTP)',
    category: 'email',
    purpose: 'Email delivery for reports, digests and digital receipts via any SMTP provider (Zoho, Google Workspace, Brevo…).',
    testKind: 'live',
    fields: [
      { key: 'host', label: 'SMTP host', envVar: 'SMTP_HOST', required: true, secret: false, placeholder: 'smtp.zoho.com' },
      { key: 'port', label: 'Port', envVar: 'SMTP_PORT', required: true, secret: false, placeholder: '587 (TLS) or 465 (implicit TLS)' },
      { key: 'user', label: 'Username', envVar: 'SMTP_USER', required: true, secret: false, placeholder: 'usually the full mailbox address' },
      { key: 'pass', label: 'Password / app password', envVar: 'SMTP_PASS', required: true, secret: true, placeholder: '••••••••' },
      { key: 'from', label: 'From address', envVar: 'SMTP_FROM', required: false, secret: false, placeholder: 'defaults to the username' },
      { key: 'fromName', label: 'From display name', envVar: 'SMTP_FROM_NAME', required: false, secret: false, placeholder: 'e.g. Repent Enterprise', help: 'The sender name customers see in their inbox.' },
      { key: 'replyTo', label: 'Reply-To address', envVar: 'SMTP_REPLY_TO', required: false, secret: false, placeholder: 'an inbox you actually read', help: 'Replies from customers go here (defaults to the From address).' },
      { key: 'secure', label: 'Force implicit TLS', envVar: 'SMTP_SECURE', required: false, secret: false, placeholder: 'true / false (auto: true on port 465)' },
    ],
  },
  {
    key: 'cloudinary',
    name: 'Cloudinary (image storage)',
    category: 'media',
    purpose: 'CDN-backed product image storage. Select as the active image provider in Settings → Image Storage once configured.',
    docsUrl: 'https://cloudinary.com',
    testKind: 'live',
    fields: [
      { key: 'cloudName', label: 'Cloud name', envVar: 'CLOUDINARY_CLOUD_NAME', required: true, secret: false, placeholder: 'your-cloud-name' },
      { key: 'apiKey', label: 'API key', envVar: 'CLOUDINARY_API_KEY', required: true, secret: false, placeholder: 'from Cloudinary Dashboard' },
      { key: 'apiSecret', label: 'API secret', envVar: 'CLOUDINARY_API_SECRET', required: true, secret: true, placeholder: '••••••••' },
    ],
  },
  {
    key: 'vercel_blob',
    name: 'Vercel Blob (image storage)',
    category: 'media',
    purpose: 'Blob image storage on the Vercel account of this deployment. Select as the active image provider in Settings → Image Storage once configured.',
    docsUrl: 'https://vercel.com/storage/blob',
    testKind: 'format',
    testNote: 'Vercel Blob has no read-only ping endpoint — the check validates the token shape; the first upload proves it.',
    fields: [
      { key: 'token', label: 'Read-write token', envVar: 'BLOB_READ_WRITE_TOKEN', required: true, secret: true, placeholder: 'vercel_blob_rw_…' },
    ],
  },
  {
    key: 'zai',
    name: 'AI Provider (Z.ai / OpenAI-compatible)',
    category: 'ai',
    purpose: 'The AI assistant and image studio: any OpenAI-compatible endpoint (OpenRouter, OpenAI, Groq, Together, DeepSeek…) or the built-in Z.ai config. Chat models are managed in AI → Models — add model codes, pick the default and test each one there.',
    requiredHint: 'At least ONE of: Z.ai config JSON, or an OpenAI-compatible key.',
    testKind: 'live',
    fields: [
      { key: 'configJson', label: 'Z.ai config JSON', envVar: 'ZAI_CONFIG_JSON', required: false, secret: true, multiline: true, placeholder: '{ "apiKey": "…", … } — the full .z-ai-config file content', help: 'Materialised securely to the server runtime; never sent to the browser.' },
      { key: 'openaiKey', label: 'OpenAI-compatible API key', envVar: 'OPENAI_API_KEY', required: false, secret: true, placeholder: 'sk-or-v1-… (OpenRouter) · sk-… (OpenAI) · gsk_… (Groq)', help: 'Works with OpenRouter, OpenAI, Groq, Together, DeepSeek and any /v1/chat/completions provider.' },
      { key: 'openaiBaseUrl', label: 'OpenAI-compatible base URL', envVar: 'OPENAI_BASE_URL', required: false, secret: false, placeholder: 'https://api.groq.com/openai/v1 (Groq) · https://openrouter.ai/api/v1 (OpenRouter)', help: 'MUST match the provider of your key — Groq: https://api.groq.com/openai/v1 · OpenRouter: https://openrouter.ai/api/v1 · default: https://api.openai.com/v1.' },
    ],
    isConfigured: (get) => Boolean(get('ZAI_CONFIG_JSON')?.trim() || get('OPENAI_API_KEY')?.trim()),
  },
];

export function integrationProvider(key: string): IntegrationProviderDef | undefined {
  return INTEGRATION_PROVIDERS.find((p) => p.key === key);
}

// ---------------------------------------------------------------------------
// Environment baseline — captured BEFORE any dashboard value is injected, so
// the status API can honestly label a value's source ('environment') even
// after process.env has been patched for this instance.
// ---------------------------------------------------------------------------
const ENV_BASELINE: Record<string, string | undefined> = {};
for (const p of INTEGRATION_PROVIDERS) {
  for (const f of p.fields) {
    const raw = process.env[f.envVar];
    ENV_BASELINE[f.envVar] = raw && raw.trim() !== '' ? raw : undefined;
  }
}

// ---------------------------------------------------------------------------
// AES-256-GCM at rest
// ---------------------------------------------------------------------------
const CREDENTIALS_KEY = 'integrations.credentials';
const ENC_KEY_KEY = 'integrations.enc-key';
const MAX_VALUE_CHARS = 100_000; // a Z.ai config JSON is large but bounded

function encryptValue(master: Buffer, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', master, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ct.toString('hex')}`;
}

function decryptValue(master: Buffer, blob: string): string {
  const [version, ivHex, tagHex, ctHex] = blob.split(':');
  if (version !== 'v1' || !ivHex || !tagHex || !ctHex) throw new Error('Unrecognised credential format.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', master, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8');
}

/** Env-supplied master key (64 hex chars) or the org's persisted random key. */
async function getMasterKey(orgId: string): Promise<Buffer> {
  const envKey = process.env.INTEGRATION_ENC_KEY?.trim();
  if (envKey && /^[0-9a-fA-F]{64}$/.test(envKey)) return Buffer.from(envKey, 'hex');
  const existing = await db.setting.findUnique({ where: { orgId_key: { orgId, key: ENC_KEY_KEY } } });
  if (existing) {
    const hex = existing.value.trim();
    if (/^[0-9a-fA-F]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  await db.setting.upsert({
    where: { orgId_key: { orgId, key: ENC_KEY_KEY } },
    create: { orgId, key: ENC_KEY_KEY, value: fresh },
    update: { value: fresh },
  });
  return Buffer.from(fresh, 'hex');
}

/**
 * Task 81 — HMAC signing key for stateless public tokens (the email
 * unsubscribe link). Same key material as the credential store: env key when
 * provided, else the org's persisted random key (auto-created on first use).
 */
export async function getOrgSigningKey(orgId: string): Promise<Buffer> {
  return getMasterKey(orgId);
}

// ---------------------------------------------------------------------------
// Load / inject
// ---------------------------------------------------------------------------
export type DashboardCreds = {
  orgId: string | null;
  values: Record<string, Record<string, string>>;
  updatedAt: Date | null;
};

const EMPTY_CREDS: DashboardCreds = { orgId: null, values: {}, updatedAt: null };

async function decryptRow(orgId: string, raw: string): Promise<Record<string, Record<string, string>>> {
  let master: Buffer;
  try {
    master = await getMasterKey(orgId);
  } catch (err) {
    console.error('[integrations] master key unavailable:', (err as Error)?.message ?? err);
    return {};
  }
  let parsed: Record<string, Record<string, string>>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error('[integrations] credentials row is not valid JSON — treating as empty (re-save to repair).');
    return {};
  }
  const out: Record<string, Record<string, string>> = {};
  for (const [providerKey, fields] of Object.entries(parsed)) {
    if (!fields || typeof fields !== 'object') continue;
    const provider: Record<string, string> = {};
    for (const [fieldKey, blob] of Object.entries(fields as Record<string, unknown>)) {
      if (typeof blob !== 'string') continue;
      try {
        provider[fieldKey] = decryptValue(master, blob);
      } catch {
        console.error(`[integrations] could not decrypt ${providerKey}.${fieldKey} — dropped (re-save to repair).`);
      }
    }
    if (Object.keys(provider).length > 0) out[providerKey] = provider;
  }
  return out;
}

/** Fresh read of the org's dashboard credentials (never cached — small row). */
export async function loadDashboardCredentials(orgId?: string | null): Promise<DashboardCreds> {
  try {
    const row = orgId
      ? await db.setting.findUnique({ where: { orgId_key: { orgId, key: CREDENTIALS_KEY } } })
      : await db.setting.findFirst({ where: { key: CREDENTIALS_KEY }, orderBy: { updatedAt: 'desc' } });
    if (!row) return orgId ? { orgId, values: {}, updatedAt: null } : EMPTY_CREDS;
    return { orgId: row.orgId, values: await decryptRow(row.orgId, row.value), updatedAt: row.updatedAt };
  } catch (err) {
    console.error('[integrations] credential load failed:', (err as Error)?.message ?? err);
    return orgId ? { orgId, values: {}, updatedAt: null } : EMPTY_CREDS;
  }
}

const CACHE = new Map<string, { at: number; promise: Promise<DashboardCreds> }>();
const CACHE_TTL_MS = 20_000;

/** envVars this instance patched (i.e. they were NOT part of the deployment env
 *  baseline) — so a later clear can restore the honest baseline state instead
 *  of leaving a stale dashboard value alive on warm instances. */
const INJECTED = new Set<string>();

function injectIntoEnv(values: Record<string, Record<string, string>>): void {
  for (const p of INTEGRATION_PROVIDERS) {
    for (const f of p.fields) {
      const v = values[p.key]?.[f.key];
      if (typeof v === 'string' && v.trim() !== '') {
        // Dashboard precedence: overwrite whatever env carried.
        process.env[f.envVar] = v;
        INJECTED.add(f.envVar);
      } else if (INJECTED.has(f.envVar)) {
        // No dashboard value anymore: restore the honest env state — the
        // deployment's original value when it had one, absent otherwise.
        if (ENV_BASELINE[f.envVar] !== undefined) process.env[f.envVar] = ENV_BASELINE[f.envVar];
        else delete process.env[f.envVar];
        INJECTED.delete(f.envVar);
      }
    }
  }
}

/**
 * Ensures this server instance sees the merged credential view. Safe to call
 * on every request: the first call per TTL window does the DB read, the rest
 * resolve from the in-memory cache. Degrades to env-only on DB failure.
 */
export function ensureIntegrationCredentials(orgId?: string | null): Promise<DashboardCreds> {
  const cacheKey = orgId ?? '*';
  const hit = CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = loadDashboardCredentials(orgId)
    .then((creds) => {
      injectIntoEnv(creds.values);
      return creds;
    })
    .catch((err) => {
      console.error('[integrations] ensure failed:', (err as Error)?.message ?? err);
      CACHE.delete(cacheKey);
      return orgId ? { orgId, values: {}, updatedAt: null } : EMPTY_CREDS;
    });
  CACHE.set(cacheKey, { at: Date.now(), promise });
  return promise;
}

/** Called after any save/clear so this instance reflects the change instantly. */
export function invalidateIntegrationCredentials(): void {
  CACHE.clear();
}

// ---------------------------------------------------------------------------
// Write path
// ---------------------------------------------------------------------------
export type SaveOutcome = { saved: string[]; cleared: string[] };

export async function saveIntegrationCredentials(
  orgId: string,
  providerKey: string,
  submitted: Record<string, string>,
): Promise<SaveOutcome> {
  const def = integrationProvider(providerKey);
  if (!def) throw new Error('Unknown integration provider.');
  const validKeys = new Set(def.fields.map((f) => f.key));
  const master = await getMasterKey(orgId);

  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: CREDENTIALS_KEY } } });
  let parsed: Record<string, Record<string, string>> = {};
  if (row) {
    try {
      parsed = JSON.parse(row.value) as Record<string, Record<string, string>>;
    } catch {
      parsed = {}; // corrupt row — saving repairs it
    }
  }

  const current: Record<string, string> = { ...(parsed[providerKey] ?? {}) };
  const saved: string[] = [];
  const cleared: string[] = [];
  for (const [fieldKey, raw] of Object.entries(submitted)) {
    if (!validKeys.has(fieldKey)) continue; // silently ignore unknown fields
    const value = String(raw ?? '').trim();
    if (value === '') {
      if (fieldKey in current) {
        delete current[fieldKey];
        cleared.push(fieldKey);
      }
    } else {
      if (value.length > MAX_VALUE_CHARS) throw new Error('Value too large.');
      current[fieldKey] = encryptValue(master, value);
      saved.push(fieldKey);
    }
  }

  if (Object.keys(current).length === 0) delete parsed[providerKey];
  else parsed[providerKey] = current;

  if (Object.keys(parsed).length === 0) {
    if (row) await db.setting.delete({ where: { orgId_key: { orgId, key: CREDENTIALS_KEY } } });
  } else {
    await db.setting.upsert({
      where: { orgId_key: { orgId, key: CREDENTIALS_KEY } },
      create: { orgId, key: CREDENTIALS_KEY, value: JSON.stringify(parsed) },
      update: { value: JSON.stringify(parsed) },
    });
  }
  invalidateIntegrationCredentials();
  return { saved, cleared };
}

export async function clearIntegrationCredentials(orgId: string, providerKey: string): Promise<void> {
  const def = integrationProvider(providerKey);
  if (!def) throw new Error('Unknown integration provider.');
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: CREDENTIALS_KEY } } });
  if (!row) return;
  let parsed: Record<string, Record<string, string>>;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    return; // nothing meaningful to clear
  }
  delete parsed[providerKey];
  if (Object.keys(parsed).length === 0) {
    await db.setting.delete({ where: { orgId_key: { orgId, key: CREDENTIALS_KEY } } });
  } else {
    await db.setting.update({ where: { orgId_key: { orgId, key: CREDENTIALS_KEY } }, data: { value: JSON.stringify(parsed) } });
  }
  invalidateIntegrationCredentials();
}

// ---------------------------------------------------------------------------
// Status snapshot (for the API/UI) — sources + masked previews, never raw secrets
// ---------------------------------------------------------------------------
export type FieldStatus = {
  key: string;
  label: string;
  envVar: string;
  required: boolean;
  secret: boolean;
  placeholder?: string;
  help?: string;
  multiline?: boolean;
  source: 'database' | 'environment' | null;
  /** masked preview (secrets) or full value (non-secrets) of the RESOLVED value */
  masked: string | null;
  /** true when a dashboard value shadows a set environment variable */
  overridden: boolean;
};

export type ProviderStatus = {
  key: string;
  name: string;
  category: ProviderCategory;
  purpose: string;
  docsUrl?: string;
  fields: FieldStatus[];
  missingRequired: string[];
  configured: boolean;
  testKind: 'live' | 'format';
  testNote?: string;
  requiredHint?: string;
  hasDashboardValues: boolean;
  /** count of env variables shadowed by dashboard values */
  overriddenCount: number;
};

export function maskSecret(value: string): string {
  const v = value.trim();
  if (v.length >= 12) return `${v.slice(0, 4)}${'•'.repeat(6)}${v.slice(-4)}`;
  if (v.length >= 4) return `${v.slice(0, 2)}${'•'.repeat(4)}`;
  return '••••';
}

function resolvedValue(envVar: string, dashboardValue: string | undefined): string | undefined {
  const db = dashboardValue && dashboardValue.trim() !== '' ? dashboardValue : undefined;
  return db ?? ENV_BASELINE[envVar];
}

export async function describeIntegrationProviders(orgId: string): Promise<{
  providers: ProviderStatus[];
  dashboardUpdatedAt: Date | null;
  summary: { configured: number; environmentOnly: number; needingAttention: number };
}> {
  const creds = await loadDashboardCredentials(orgId);
  let configured = 0;
  let environmentOnly = 0;
  let needingAttention = 0;

  const providers: ProviderStatus[] = INTEGRATION_PROVIDERS.map((p) => {
    const fields: FieldStatus[] = p.fields.map((f) => {
      const dbVal = creds.values[p.key]?.[f.key];
      const envVal = ENV_BASELINE[f.envVar];
      const value = resolvedValue(f.envVar, dbVal);
      return {
        key: f.key,
        label: f.label,
        envVar: f.envVar,
        required: f.required,
        secret: f.secret,
        placeholder: f.placeholder,
        help: f.help,
        multiline: f.multiline,
        source: dbVal ? 'database' : envVal ? 'environment' : null,
        masked: value ? (f.secret ? maskSecret(value) : value.trim()) : null,
        overridden: Boolean(dbVal && envVal),
      };
    });
    const get = (envVar: string) => resolvedValue(envVar, creds.values[p.key]?.[p.fields.find((x) => x.envVar === envVar)?.key ?? '']);
    const isConfigured = p.isConfigured
      ? p.isConfigured(get)
      : p.fields.filter((f) => f.required).every((f) => Boolean(get(f.envVar)?.trim()));
    const missingRequired = p.isConfigured
      ? []
      : p.fields.filter((f) => f.required && !get(f.envVar)?.trim()).map((f) => f.key);
    const hasDb = Object.values(creds.values[p.key] ?? {}).length > 0;
    const overriddenCount = fields.filter((x) => x.overridden).length;
    if (isConfigured) {
      if (hasDb) configured++;
      else environmentOnly++;
    } else {
      needingAttention++;
    }
    return {
      key: p.key,
      name: p.name,
      category: p.category,
      purpose: p.purpose,
      docsUrl: p.docsUrl,
      fields,
      missingRequired,
      configured: isConfigured,
      testKind: p.testKind,
      testNote: p.testNote,
      requiredHint: p.requiredHint,
      hasDashboardValues: hasDb,
      overriddenCount,
    };
  });

  return {
    providers,
    dashboardUpdatedAt: creds.updatedAt,
    summary: { configured, environmentOnly, needingAttention },
  };
}

// ---------------------------------------------------------------------------
// Honest connection tests — each provider gets the strongest SAFE check that
// exists. Live tests hit read-only endpoints (or a minimal completion for the
// AI SDK); format checks are labelled as such and never pretend more.
// ---------------------------------------------------------------------------
export type TestResult = {
  ok: boolean;
  kind: 'live' | 'format';
  message: string;
  at: string;
};

const TEST_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function now(): string {
  return new Date().toISOString();
}

/** The merged value the tests should verify (dashboard → env), for one var. */
function merged(envVar: string): string | undefined {
  const raw = process.env[envVar];
  return raw && raw.trim() !== '' ? raw.trim() : undefined;
}

export async function testIntegrationConnection(providerKey: string): Promise<TestResult> {
  const def = integrationProvider(providerKey);
  if (!def) return { ok: false, kind: 'format', message: 'Unknown integration provider.', at: now() };

  switch (def.key) {
    case 'paystack': {
      const secret = merged('PAYSTACK_SECRET_KEY');
      if (!secret) return { ok: false, kind: 'live', message: 'No secret key is set — nothing to test.', at: now() };
      try {
        const res = await fetchWithTimeout('https://api.paystack.co/transaction?perPage=1', {
          headers: { Authorization: `Bearer ${secret}` },
        });
        if (res.ok) return { ok: true, kind: 'live', message: 'Verified live with Paystack — the secret key is accepted and the integration is ready.', at: now() };
        if (res.status === 401) return { ok: false, kind: 'live', message: 'Paystack rejected the secret key (401 Unauthorized) — check the key and its environment (live vs test).', at: now() };
        return { ok: false, kind: 'live', message: `Paystack answered HTTP ${res.status} — the key was sent but the API did not accept the call.`, at: now() };
      } catch (err: any) {
        return { ok: false, kind: 'live', message: `Could not reach Paystack: ${err?.name === 'AbortError' ? 'timed out' : String(err?.message ?? err).slice(0, 160)}`, at: now() };
      }
    }

    case 'email': {
      const host = merged('SMTP_HOST');
      const port = merged('SMTP_PORT');
      const user = merged('SMTP_USER');
      const pass = merged('SMTP_PASS');
      if (!host || !port || !user || !pass) return { ok: false, kind: 'live', message: 'SMTP is not fully configured — host, port, username and password are all required.', at: now() };
      try {
        const nodemailer = (await import('nodemailer')).default;
        const portNum = parseInt(port, 10);
        const transporter = nodemailer.createTransport({
          host,
          port: portNum,
          secure: merged('SMTP_SECURE') === 'true' || portNum === 465,
          auth: { user, pass },
          connectionTimeout: TEST_TIMEOUT_MS,
          greetingTimeout: TEST_TIMEOUT_MS,
          socketTimeout: TEST_TIMEOUT_MS,
        });
        await transporter.verify();
        return { ok: true, kind: 'live', message: `SMTP handshake verified with ${host}:${port} — credentials accepted, no email was sent.`, at: now() };
      } catch (err: any) {
        return { ok: false, kind: 'live', message: `SMTP verification failed: ${String(err?.message ?? err).slice(0, 200)}`, at: now() };
      }
    }

    case 'whatsapp': {
      const token = merged('WHATSAPP_TOKEN');
      const phoneId = merged('WHATSAPP_PHONE_ID');
      if (!token || !phoneId) return { ok: false, kind: 'live', message: 'WhatsApp Business needs both the access token and the phone number ID.', at: now() };
      try {
        const res = await fetchWithTimeout(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}?access_token=${encodeURIComponent(token)}`);
        if (!res.ok) {
          return { ok: false, kind: 'live', message: `Meta Graph API answered HTTP ${res.status} — the token or phone number ID was not accepted.`, at: now() };
        }
        const data = await res.json().catch(() => null) as any;
        const number = typeof data?.display_phone_number === 'string' ? ` (${data.display_phone_number})` : '';
        return { ok: true, kind: 'live', message: `Verified with Meta — the WhatsApp Business number${number} is reachable.`, at: now() };
      } catch (err: any) {
        return { ok: false, kind: 'live', message: `Could not reach the Meta Graph API: ${err?.name === 'AbortError' ? 'timed out' : String(err?.message ?? err).slice(0, 160)}`, at: now() };
      }
    }

    case 'cloudinary': {
      const cloud = merged('CLOUDINARY_CLOUD_NAME');
      const key = merged('CLOUDINARY_API_KEY');
      const secret = merged('CLOUDINARY_API_SECRET');
      if (!cloud || !key || !secret) return { ok: false, kind: 'live', message: 'Cloudinary needs the cloud name, API key and API secret.', at: now() };
      try {
        const basic = Buffer.from(`${key}:${secret}`).toString('base64');
        const res = await fetchWithTimeout(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/ping`, {
          headers: { Authorization: `Basic ${basic}` },
        });
        if (res.ok) return { ok: true, kind: 'live', message: `Cloudinary ping verified for cloud “${cloud}” — credentials accepted.`, at: now() };
        return { ok: false, kind: 'live', message: `Cloudinary answered HTTP ${res.status} — the credentials or cloud name were not accepted.`, at: now() };
      } catch (err: any) {
        return { ok: false, kind: 'live', message: `Could not reach Cloudinary: ${err?.name === 'AbortError' ? 'timed out' : String(err?.message ?? err).slice(0, 160)}`, at: now() };
      }
    }

    case 'sms': {
      const apiKey = merged('SMS_API_KEY');
      const sender = merged('SMS_SENDER_ID');
      if (!apiKey || !sender) return { ok: false, kind: 'live', message: 'SMS needs both the API key and the sender ID.', at: now() };
      if (apiKey.length < 6) return { ok: false, kind: 'live', message: 'That API key looks too short for an Arkesel-shaped gateway.', at: now() };
      if (sender.length < 3 || sender.length > 11) return { ok: false, kind: 'live', message: 'Sender IDs are 3–11 characters on Ghanaian networks.', at: now() };
      const endpoint = merged('SMS_API_URL');
      if (endpoint) {
        try {
          new URL(endpoint);
        } catch {
          return { ok: false, kind: 'live', message: 'The custom API endpoint is not a valid URL.', at: now() };
        }
      }
      // Task 81 — LIVE probe: the zero-cost Arkesel balance endpoint proves
      // the API key (and reports the business's own credit balance) without
      // sending anything. Custom Arkesel-shaped proxies without this endpoint
      // still pass on the shape checks with an honest note.
      const customProxy = endpoint && !endpoint.includes('arkesel.com');
      if (customProxy) {
        return { ok: true, kind: 'live', message: 'Format checks passed for the custom gateway endpoint. Live balance probing only applies to Arkesel itself — use a Test delivery in Communication to prove the path end to end.', at: now() };
      }
      try {
        const base = (merged('SMS_API_URL') || 'https://sms.arkesel.com').replace(/\/+$/, '');
        const apiRoot = base.indexOf('/api/') > 0 ? base.slice(0, base.indexOf('/api/')) : base;
        const res = await fetchWithTimeout(`${apiRoot}/api/v2/clients/balance-details`, {
          method: 'GET',
          headers: { 'api-key': apiKey },
        });
        let parsed: any = null;
        try { parsed = await res.json(); } catch { parsed = null; }
        if (res.ok && parsed?.status === 'success') {
          const b = parsed?.data;
          const balance = b?.sms_balance !== undefined && b?.sms_balance !== null ? String(b.sms_balance) : null;
          return { ok: true, kind: 'live', message: `Verified with Arkesel — the API key is accepted.${balance ? ` SMS credit balance: ${balance}.` : ''}${merged('SMS_SANDBOX') === 'true' ? ' Sandbox mode is ON: messages are accepted but not delivered to networks.' : ''}`, at: now() };
        }
        if (res.status === 401 || res.status === 403) return { ok: false, kind: 'live', message: 'Arkesel rejected the API key — check the key in the Arkesel dashboard (SMS API section).', at: now() };
        return { ok: false, kind: 'live', message: `Arkesel answered HTTP ${res.status} — the balance probe was not accepted.`, at: now() };
      } catch (err: any) {
        return { ok: false, kind: 'live', message: `Could not reach Arkesel: ${err?.name === 'AbortError' ? 'timed out' : String(err?.message ?? err).slice(0, 160)}`, at: now() };
      }
    }

    case 'vercel_blob': {
      const token = merged('BLOB_READ_WRITE_TOKEN');
      if (!token) return { ok: false, kind: 'format', message: 'No read-write token is set — nothing to test.', at: now() };
      if (!token.startsWith('vercel_blob_rw')) {
        return { ok: false, kind: 'format', message: 'Vercel Blob read-write tokens start with “vercel_blob_rw” — this does not look like one.', at: now() };
      }
      return { ok: true, kind: 'format', message: 'Token shape verified — Vercel Blob has no read-only ping; the first upload proves the token.', at: now() };
    }

    case 'zai': {
      const openaiKey = merged('OPENAI_API_KEY');
      const configJson = merged('ZAI_CONFIG_JSON');
      if (openaiKey) {
        const base = (merged('OPENAI_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '');
        try {
          const res = await fetchWithTimeout(`${base}/models`, { headers: { Authorization: `Bearer ${openaiKey}` } });
          if (res.ok) return { ok: true, kind: 'live', message: `Verified with the OpenAI-compatible endpoint (${base}) — the API key is accepted. For a full end-to-end check of each model code, use the Test button in AI → Models.`, at: now() };
          if (res.status === 401) return { ok: false, kind: 'live', message: `The endpoint answered HTTP 401 — the API key was not accepted. Check that the key belongs to the provider in the base URL (${base}).`, at: now() };
          return { ok: false, kind: 'live', message: `The endpoint answered HTTP ${res.status} — the API key was not accepted.`, at: now() };
        } catch (err: any) {
          return { ok: false, kind: 'live', message: `Could not reach the OpenAI-compatible endpoint: ${err?.name === 'AbortError' ? 'timed out' : String(err?.message ?? err).slice(0, 160)}`, at: now() };
        }
      }
      if (configJson) {
        try {
          JSON.parse(configJson); // shape check first — a broken config can only fail confusingly inside the SDK
        } catch {
          return { ok: false, kind: 'live', message: 'The Z.ai config is not valid JSON — paste the full .z-ai-config file content.', at: now() };
        }
        try {
          // Materialise exactly like the runtime does, then ask for 8 tokens.
          const candidates = [path.join(process.cwd(), '.z-ai-config'), path.join(os.homedir(), '.z-ai-config'), '/etc/.z-ai-config'];
          if (!candidates.some((p) => fs.existsSync(p)) || process.env.HOME === '/tmp') {
            fs.writeFileSync('/tmp/.z-ai-config', configJson, 'utf-8');
            process.env.HOME = '/tmp';
          }
          const { default: ZAI } = await import('z-ai-web-dev-sdk');
          const zai = await ZAI.create();
          const completion = await zai.chat.completions.create({
            messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
            max_tokens: 8,
            thinking: { type: 'disabled' },
          });
          const content = completion.choices?.[0]?.message?.content;
          if (typeof content === 'string' && content.trim() !== '') {
            return { ok: true, kind: 'live', message: 'Verified end-to-end with the Z.ai service — a minimal completion came back.', at: now() };
          }
          return { ok: false, kind: 'live', message: 'The Z.ai service accepted the config but returned an empty response.', at: now() };
        } catch (err: any) {
          return { ok: false, kind: 'live', message: `The Z.ai test failed: ${String(err?.message ?? err).slice(0, 200)}`, at: now() };
        }
      }
      return { ok: false, kind: 'live', message: 'No AI credential is set — provide the Z.ai config JSON or an OpenAI-compatible key.', at: now() };
    }

    default:
      return { ok: false, kind: 'format', message: 'This provider has no test implemented.', at: now() };
  }
}
