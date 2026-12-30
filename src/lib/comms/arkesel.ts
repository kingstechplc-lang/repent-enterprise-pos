// Repent Enterprise — Arkesel provider adapter (Task 81). Developed and
// Powered by KINGSTECH PLC.
//
// Everything here follows the OFFICIAL Arkesel OpenAPI specification
// (api_spec.v2.4.0, developers.arkesel.com):
//   POST {base}/api/v2/sms/send          — send (single/bulk), optional
//        { sandbox: true } (never hits the network, never burns balance) and
//        { callback_url } (signed delivery callbacks), returns
//        { status: 'success', data: [{ recipient, id }], invalid_numbers? }
//   GET  {base}/api/v2/clients/balance-details — { status, data: { sms_balance, main_balance } }
//   POST {base}/api/v2/sms/message-reports  { msg_ids: [...] } — per-UUID { status, sent_at_time, ... }
//   POST {base}/api/otp/generate / /api/otp/verify — the OTP pair (billed to the Main balance)
//   Callbacks are signed: X-Arkesel-Webhook-{Timestamp,Signature,Id}; the
//   signature is HMAC-SHA256 over `${timestamp}.${canonicalJson(params)}` with
//   `v1=<hex>` (comma-separated during secret rotation); reject >5 min old.
//
// SECURITY: every call is server-side, keyed by SMS_API_KEY (env or the
// encrypted Integrations store via ensureIntegrationCredentials); credentials
// never reach the browser and are never logged. Errors are typed so the queue
// can distinguish TERMINAL failures (auth / balance / validation — no blind
// retry) from RETRYABLE ones (network / timeout / 5xx).
import { createHmac, timingSafeEqual } from 'crypto';

export type ArkeselSendResult = {
  /** 'SENT' only when the gateway accepted the request (status success). */
  status: 'SENT' | 'FAILED';
  /** per-recipient provider UUIDs — the delivery-report reconciliation key */
  messageIds: { recipient: string; id: string }[];
  /** recipients the gateway itself rejected as invalid numbers */
  invalidNumbers: string[];
  /** TERMINAL = config/balance/validation (retrying is pointless); RETRYABLE = transient */
  failureKind: 'TERMINAL' | 'RETRYABLE';
  error?: string;
  /** sandbox mode was active — Arkesel accepted the request but did NOT deliver */
  sandbox: boolean;
};

export type ArkeselBalance = { smsBalance: number | null; mainBalance: number | null; raw: string };

const DEFAULT_BASE = 'https://sms.arkesel.com';
const ARKESEL_TIMEOUT_MS = 12_000;

export function arkeselApiKey(): string | null {
  const key = process.env.SMS_API_KEY?.trim();
  return key && key.length > 5 ? key : null;
}

export function arkeselSenderId(): string | null {
  const id = process.env.SMS_SENDER_ID?.trim();
  return id && id.length > 0 ? id : null;
}

export function arkeselSandbox(): boolean {
  return process.env.SMS_SANDBOX?.trim().toLowerCase() === 'true';
}

/** True when Arkesel is the active gateway (no custom SMS_API_URL override). */
export function usingArkeselDefault(): boolean {
  const custom = process.env.SMS_API_URL?.trim();
  return !custom || custom.startsWith(DEFAULT_BASE);
}

/** The API root every non-send endpoint hangs off. */
function arkeselBase(): string {
  const custom = process.env.SMS_API_URL?.trim();
  if (custom && /^https?:\/\//.test(custom)) {
    const idx = custom.indexOf('/api/');
    return idx > 0 ? custom.slice(0, idx) : custom.replace(/\/+$/, '');
  }
  return DEFAULT_BASE;
}

/**
 * The send endpoint. SMS_API_URL (when set) is honoured as a FULL endpoint
 * URL — the long-standing contract for Arkesel-shaped gateway proxies — so
 * existing deployments keep working unchanged. The default is the CURRENT
 * documented path (/api/v2/sms/send).
 */
function arkeselSendUrl(): string {
  const custom = process.env.SMS_API_URL?.trim();
  if (custom && /^https?:\/\//.test(custom)) return custom;
  return `${DEFAULT_BASE}/api/v2/sms/send`;
}

/** Our public webhook base for callback_url (optional — polling also works). */
function callbackBaseUrl(): string | null {
  const explicit = process.env.COMMS_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel}`;
  const site = process.env.SITE_HOST?.trim();
  if (site) return site.startsWith('http') ? site.replace(/\/+$/, '') : `https://${site.replace(/\/+$/, '')}`;
  return null;
}

async function arkeselFetch(url: string, init: RequestInit): Promise<{ res: Response; body: string; parseFailed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ARKESEL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const body = await res.text().catch(() => '');
    return { res, body, parseFailed: false };
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json', 'api-key': arkeselApiKey()! };
}

function classifyHttp(status: number): 'TERMINAL' | 'RETRYABLE' {
  // 401 key / 402 balance / 403 gateway-inactive / 422 validation → terminal.
  // 429 rate limit, 5xx and anything unexpected → retry with backoff.
  if ([401, 402, 403, 422, 400, 404].includes(status)) return 'TERMINAL';
  return 'RETRYABLE';
}

function errorSlice(s: unknown, n = 200): string {
  return String(s ?? '').slice(0, n);
}

/**
 * Send one SMS to one or many E.164 recipients (233…). Never throws — the
 * queue records the typed outcome either way.
 */
export async function arkeselSend(opts: {
  recipients: string[]; // 233XXXXXXXXX form
  message: string;
  senderId?: string | null;
}): Promise<ArkeselSendResult> {
  const key = arkeselApiKey();
  const sender = (opts.senderId?.trim() || arkeselSenderId());
  const sandbox = arkeselSandbox();
  if (!key || !sender) {
    return { status: 'FAILED', messageIds: [], invalidNumbers: [], failureKind: 'TERMINAL', error: 'NOT_CONFIGURED', sandbox };
  }
  const recipients = [...new Set(opts.recipients.map((r) => String(r).replace(/^\+/, '').trim()).filter(Boolean))];
  if (recipients.length === 0) {
    return { status: 'FAILED', messageIds: [], invalidNumbers: [], failureKind: 'TERMINAL', error: 'NO_RECIPIENTS', sandbox };
  }

  const base = callbackBaseUrl();
  const payload: Record<string, unknown> = {
    sender,
    message: opts.message,
    recipients,
    ...(sandbox ? { sandbox: true } : {}),
    ...(base ? { callback_url: `${base}/api/webhooks/arkesel` } : {}),
  };

  try {
    const { res, body } = await arkeselFetch(arkeselSendUrl(), {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });

    let parsed: any = null;
    try { parsed = JSON.parse(body); } catch { parsed = null; }

    if (res.ok && (parsed?.status === 'success' || Array.isArray(parsed?.data))) {
      // v2 contract: data: [{ recipient, id }] (+ optional invalid_numbers)
      const messageIds: { recipient: string; id: string }[] = [];
      const invalidNumbers: string[] = [];
      for (const row of Array.isArray(parsed?.data) ? parsed.data : []) {
        if (row && typeof row.recipient === 'string' && typeof row.id === 'string') messageIds.push({ recipient: row.recipient, id: row.id });
        if (row && Array.isArray(row.invalid_numbers)) invalidNumbers.push(...row.invalid_numbers.map((n: unknown) => String(n)));
      }
      if (Array.isArray(parsed?.invalid_numbers)) invalidNumbers.push(...parsed.invalid_numbers.map((n: unknown) => String(n)));
      // Old-shaped proxies may answer 200 without per-recipient ids — honest
      // partial: accepted, but no delivery-report refs (tracking unavailable).
      return { status: 'SENT', messageIds, invalidNumbers, failureKind: 'TERMINAL', sandbox };
    }

    const reason = String(parsed?.message ?? parsed?.error ?? body ?? '');
    return {
      status: 'FAILED',
      messageIds: [],
      invalidNumbers: Array.isArray(parsed?.invalid_numbers) ? parsed.invalid_numbers.map((n: unknown) => String(n)) : [],
      failureKind: classifyHttp(res.status),
      error: `HTTP ${res.status}${reason ? `: ${errorSlice(reason)}` : ''}`,
      sandbox,
    };
  } catch (err: any) {
    return {
      status: 'FAILED',
      messageIds: [],
      invalidNumbers: [],
      failureKind: 'RETRYABLE',
      error: err?.name === 'AbortError' ? `Timed out after ${ARKESEL_TIMEOUT_MS / 1000}s.` : errorSlice(err?.message ?? err, 200),
      sandbox,
    };
  }
}

/** Account balances — a zero-cost live probe that proves the API key. */
export async function arkeselBalance(): Promise<ArkeselBalance & { error?: string }> {
  const key = arkeselApiKey();
  if (!key) return { smsBalance: null, mainBalance: null, raw: '', error: 'NOT_CONFIGURED' };
  try {
    const { res, body } = await arkeselFetch(`${arkeselBase()}/api/v2/clients/balance-details`, {
      method: 'GET',
      headers: authHeaders(),
    });
    let parsed: any = null;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    if (!res.ok || parsed?.status !== 'success') {
      return { smsBalance: null, mainBalance: null, raw: body.slice(0, 400), error: `HTTP ${res.status}` };
    }
    const data = parsed?.data ?? {};
    const sms = data?.sms_balance !== undefined && data?.sms_balance !== null ? Number(data.sms_balance) : null;
    const main = typeof data?.main_balance === 'string'
      ? Number(data.main_balance.replace(/[^\d.]/g, ''))
      : data?.main_balance !== undefined && data?.main_balance !== null ? Number(data.main_balance) : null;
    return {
      smsBalance: Number.isFinite(sms as number) ? (sms as number) : null,
      mainBalance: Number.isFinite(main as number) ? (main as number) : null,
      raw: body.slice(0, 400),
    };
  } catch (err: any) {
    return { smsBalance: null, mainBalance: null, raw: '', error: errorSlice(err?.message ?? err) };
  }
}

export type ArkeselReportRow = {
  id: string;
  status?: string;
  recipient?: string;
  sender?: string;
  message?: string;
  sentAt?: string;
  error?: string;
};

/**
 * Batch delivery reports by provider UUID — the polling half of delivery
 * tracking (the webhook is the push half; both are idempotent).
 */
export async function arkeselMessageReports(msgIds: string[]): Promise<{ ok: boolean; rows: ArkeselReportRow[]; error?: string }> {
  const key = arkeselApiKey();
  if (!key) return { ok: false, rows: [], error: 'NOT_CONFIGURED' };
  if (msgIds.length === 0) return { ok: true, rows: [] };
  try {
    const { res, body } = await arkeselFetch(`${arkeselBase()}/api/v2/sms/message-reports`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ msg_ids: msgIds.slice(0, 100) }),
    });
    let parsed: any = null;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    if (!res.ok || parsed?.status !== 'success' || typeof parsed?.data !== 'object' || parsed?.data === null) {
      return { ok: false, rows: [], error: `HTTP ${res.status}: ${errorSlice(body, 160)}` };
    }
    const rows: ArkeselReportRow[] = [];
    for (const [id, raw] of Object.entries(parsed.data as Record<string, unknown>)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      rows.push({
        id,
        status: typeof r.status === 'string' ? r.status : undefined,
        recipient: typeof r.recipient === 'string' ? r.recipient : undefined,
        sender: typeof r.sender === 'string' ? r.sender : undefined,
        sentAt: typeof r.sent_at_time === 'string' ? r.sent_at_time : undefined,
        error: r.status === 'error' ? String(r.response ?? 'message does not exist') : undefined,
      });
    }
    return { ok: true, rows };
  } catch (err: any) {
    return { ok: false, rows: [], error: errorSlice(err?.message ?? err) };
  }
}

// ---------------------------------------------------------------------------
// OTP (Phone Verification API) — documented pair. NOTE: Arkesel bills OTP to
// the account's MAIN balance, not SMS credits; codes are never logged here.
// ---------------------------------------------------------------------------
export type OtpSendResult = { ok: boolean; code?: string; message?: string };
export type OtpVerifyResult = { verified: boolean; code?: string; message?: string };

export async function arkeselOtpGenerate(opts: {
  number: string; // E.164 (233…)
  senderId?: string | null;
  messageTemplate?: string; // must contain %otp_code%
  expiryMinutes?: number; // 1-10, documented range
  length?: number; // 6-15, documented range
  type?: 'numeric' | 'alphanumeric';
}): Promise<OtpSendResult> {
  const key = arkeselApiKey();
  const sender = (opts.senderId?.trim() || arkeselSenderId());
  if (!key || !sender) return { ok: false, message: 'NOT_CONFIGURED' };
  try {
    const { res, body } = await arkeselFetch(`${arkeselBase()}/api/otp/generate`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        expiry: Math.min(10, Math.max(1, opts.expiryMinutes ?? 5)),
        length: Math.min(15, Math.max(6, opts.length ?? 6)),
        medium: 'sms',
        message: opts.messageTemplate ?? 'Your Repent Enterprise verification code is %otp_code%',
        number: opts.number.replace(/^\+/, ''),
        sender_id: sender.slice(0, 11),
        type: opts.type ?? 'numeric',
      }),
    });
    let parsed: any = null;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    // Documented success code is '1000' for generate, '1100' for verify.
    if (res.ok && String(parsed?.code) === '1000') return { ok: true, code: '1000', message: String(parsed?.message ?? 'OTP is being processed for delivery.') };
    return { ok: false, code: String(parsed?.code ?? res.status), message: errorSlice(parsed?.message ?? body, 180) };
  } catch (err: any) {
    return { ok: false, message: errorSlice(err?.message ?? err) };
  }
}

export async function arkeselOtpVerify(opts: { number: string; code: string }): Promise<OtpVerifyResult> {
  const key = arkeselApiKey();
  if (!key) return { verified: false, message: 'NOT_CONFIGURED' };
  try {
    const { res, body } = await arkeselFetch(`${arkeselBase()}/api/otp/verify`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ code: opts.code.trim(), number: opts.number.replace(/^\+/, '') }),
    });
    let parsed: any = null;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    if (String(parsed?.code) === '1100' || (res.ok && /success/i.test(String(parsed?.message ?? '')))) {
      return { verified: true, code: '1100', message: 'Successful' };
    }
    return { verified: false, code: String(parsed?.code ?? res.status), message: errorSlice(parsed?.message ?? body, 180) };
  } catch (err: any) {
    return { verified: false, message: errorSlice(err?.message ?? err) };
  }
}

// ---------------------------------------------------------------------------
// Webhook signature verification — implements the documented algorithm
// exactly (canonical JSON with sorted keys, unicode-escaped like PHP's
// json_encode, '.'-joined with the timestamp, HMAC-SHA256, v1=, comma-
// separated during secret rotation, timing-safe compare, 5-minute window).
// ---------------------------------------------------------------------------
function sortRecursively(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortRecursively);
  if (value !== null && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((sorted, key) => {
        sorted[key] = sortRecursively((value as Record<string, unknown>)[key]);
        return sorted;
      }, {});
  }
  return value;
}

function phpCompatibleJson(value: unknown): string {
  return JSON.stringify(value).replace(/[^\x00-\x7F]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function extractSignatures(signatureHeader: string): string[] {
  return signatureHeader
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1='))
    .map((part) => part.slice(3));
}

function timingSafeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  if (expected.length !== received.length || expected.length === 0) return false;
  return timingSafeEqual(expected, received);
}

export function verifyArkeselCallback(params: {
  payload: Record<string, unknown>;
  timestampHeader: string;
  signatureHeader: string;
  secret: string;
  now?: Date;
}): boolean {
  const { payload, timestampHeader, signatureHeader, secret } = params;
  if (!/^\d+$/.test(timestampHeader)) return false;
  const nowSec = Math.floor((params.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSec - Number(timestampHeader)) > 300) return false; // documented replay window
  const canonical = `${timestampHeader}.${phpCompatibleJson(sortRecursively(payload))}`;
  const computed = createHmac('sha256', secret).update(canonical).digest('hex');
  return extractSignatures(signatureHeader).some((received) => timingSafeHexEqual(computed, received));
}

/** The callback verification secret (env or the Integrations-stored value). */
export function arkeselWebhookSecret(): string | null {
  const s = process.env.ARKESEL_WEBHOOK_SECRET?.trim();
  return s && s.length > 0 ? s : null;
}

// ---------------------------------------------------------------------------
// Delivery-status normalization — the gateway vocabulary → our honest states.
// Only 'DELIVERED' (exact) promotes a row to DELIVERED; known failure words
// fail it; everything else is left exactly as it was.
// ---------------------------------------------------------------------------
const DELIVERED_STATUSES = new Set(['DELIVERED']);
const FAILED_STATUSES = new Set(['FAILED', 'UNDELIVERED', 'REJECTED', 'EXPIRED', 'BLOCKED', 'DND', 'INVALID']);

export function normalizeDeliveryStatus(raw: string | null | undefined): 'DELIVERED' | 'FAILED' | 'PENDING' {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return 'PENDING';
  if (DELIVERED_STATUSES.has(s)) return 'DELIVERED';
  if (FAILED_STATUSES.has(s)) return 'FAILED';
  return 'PENDING';
}
