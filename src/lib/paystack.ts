// Repent Enterprise — Paystack server-side REST client (GHS card & mobile money).
// Developed and Powered by KINGSTECH PLC.
//
// SECURITY: this module is server-only. The SECRET key and the WEBHOOK secret
// never reach the frontend; only the config route exposes a boolean `configured`
// flag plus the PUBLIC key. Amounts are integer pesewas end-to-end (1 GHS = 100
// pesewas) which is exactly the smallest currency unit Paystack expects for GHS
// — no floating-point conversion is ever performed.
//
// API reference (verified against production Ghana integrations and the v2
// docs at paystack.com/docs/v2/gh/payments):
//   POST /transaction/initialize — hosted checkout (card, bank, mobile_money …)
//   POST /charge                — direct Ghana Mobile Money push (mtn | vod | atl)
//   GET  /transaction/verify/:reference
//   POST /refund                — create refund (status pending until confirmed)
//   GET  /refund/:id           — provider-confirmed refund status
// Webhooks: x-paystack-signature = HMAC-SHA512(rawBody, webhookSecret || secretKey)
import { ApiError } from '@/lib/api';

const PAYSTACK_BASE = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 20_000;

/** Ghana Mobile Money networks as coded by Paystack's charge API. */
export type MomoProvider = 'mtn' | 'vod' | 'atl';

export const MOMO_PROVIDERS: Record<MomoProvider, { label: string; prefixes: string[] }> = {
  mtn: { label: 'MTN MoMo', prefixes: ['024', '054', '055', '059', '025'] },
  vod: { label: 'Telecel Cash', prefixes: ['020', '050'] },
  atl: { label: 'AirtelTigo Money', prefixes: ['026', '056', '027', '057'] },
};

/** Configured only when a secret key exists — the single gate for every gateway call. */
export function paystackSecret(): string | null {
  const key = process.env.PAYSTACK_SECRET_KEY?.trim();
  return key && key.length > 10 ? key : null;
}

export function paystackWebhookSecret(): string | null {
  // A dedicated webhook secret (newer Paystack dashboards) takes precedence;
  // by default Paystack signs webhooks with the secret key.
  const wh = process.env.PAYSTACK_WEBHOOK_SECRET?.trim();
  return wh && wh.length > 10 ? wh : paystackSecret();
}

export function paystackConfigured(): boolean {
  return paystackSecret() !== null;
}

/** GHS → smallest currency unit: Paystack expects integer pesewas for GHS.
 *  Our DB already stores integer pesewas (schema convention), so this is an
 *  exact assertion pass-through — precise by construction, never float math. */
export function toPaystackAmount(amountPesewas: number): number {
  if (!Number.isInteger(amountPesewas)) throw new ApiError(500, 'AMOUNT_NOT_INTEGER', 'Amount must be integer pesewas.');
  if (amountPesewas <= 0) throw new ApiError(400, 'INVALID_AMOUNT', 'Amount must be positive.');
  return amountPesewas;
}

/** Normalize any Ghana phone form (+233…, 233…, 0…) to local 0XXXXXXXXX. */
export function normalizeGhanaPhone(raw: string): string | null {
  const digits = String(raw ?? '').replace(/[\s\-()]/g, '');
  if (/^\+233\d{9}$/.test(digits)) return `0${digits.slice(4)}`;
  if (/^233\d{9}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^0\d{9}$/.test(digits)) return digits;
  return null;
}

/** The network a local Ghana phone belongs to (by prefix), or null. */
export function networkForPhone(localPhone: string): MomoProvider | null {
  const prefix = localPhone.slice(0, 3);
  for (const [code, meta] of Object.entries(MOMO_PROVIDERS) as [MomoProvider, { prefixes: string[] }][]) {
    if (meta.prefixes.includes(prefix)) return code;
  }
  return null;
}

export type PaystackCall =
  | { ok: true; data: Record<string, any> }
  | { ok: false; httpStatus: number; message: string; data?: Record<string, any> };

async function paystackCall(
  path: string,
  init: { method: 'GET' | 'POST'; body?: Record<string, any> },
): Promise<PaystackCall> {
  const secret = paystackSecret();
  if (!secret) throw new ApiError(503, 'PAYSTACK_NOT_CONFIGURED', 'The Paystack payment gateway is not configured on this deployment. Ask KINGSTECH PLC to set PAYSTACK_SECRET_KEY.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${PAYSTACK_BASE}${path}`, {
      method: init.method,
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    let json: any = {};
    try { json = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok || json?.status !== true) {
      return { ok: false, httpStatus: res.status, message: json?.message || `Paystack error (HTTP ${res.status})`, data: json?.data };
    }
    return { ok: true, data: json.data ?? {} };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { ok: false, httpStatus: 0, message: 'Paystack did not respond in time. The payment attempt stays pending — check its status before retrying.' };
    }
    // Network failure reaching Paystack — NEVER treat as payment failure; the
    // caller keeps the attempt pending for recovery/reconciliation.
    return { ok: false, httpStatus: 0, message: 'Could not reach Paystack. Check your internet connection and try again.' };
  } finally {
    clearTimeout(timer);
  }
}

/** Hosted checkout (card, bank, QR, mobile money page) — returns the hosted page URL. */
export async function initializeCheckout(p: {
  amountPesewas: number; reference: string; email: string; callbackUrl: string;
}): Promise<{ authorizationUrl: string; accessCode: string }> {
  const res = await paystackCall('/transaction/initialize', {
    method: 'POST',
    body: {
      amount: toPaystackAmount(p.amountPesewas),
      currency: 'GHS',
      email: p.email,
      reference: p.reference,
      callback_url: p.callbackUrl,
      channels: ['card', 'mobile_money', 'bank'],
    },
  });
  if (!res.ok) throw new ApiError(502, 'PAYSTACK_ERROR', res.message);
  const url = String(res.data.authorization_url ?? '');
  if (!/^https:\/\//.test(url)) throw new ApiError(502, 'PAYSTACK_ERROR', 'Paystack returned an invalid checkout URL.');
  return { authorizationUrl: url, accessCode: String(res.data.access_code ?? '') };
}

/** Direct Mobile Money charge — Paystack pushes the approval prompt to the customer's phone. */
export async function chargeMobileMoney(p: {
  amountPesewas: number; reference: string; email: string; phone: string; provider: MomoProvider;
}): Promise<{ status: string; displayText: string | null }> {
  const res = await paystackCall('/charge', {
    method: 'POST',
    body: {
      amount: toPaystackAmount(p.amountPesewas),
      currency: 'GHS',
      email: p.email,
      reference: p.reference,
      mobile_money: { phone: p.phone, provider: p.provider },
    },
  });
  if (!res.ok) throw new ApiError(502, 'PAYSTACK_ERROR', res.message);
  return {
    status: String(res.data.status ?? 'pending'), // pay_offline | pending | ongoing | success …
    displayText: res.data.display_text ? String(res.data.display_text) : null,
  };
}

export type VerifiedTransaction = {
  found: true;
  status: string; // success | failed | abandoned | reversed | ongoing | pending | processing | queued …
  amount: number; // pesewas as reported by Paystack
  currency: string;
  reference: string;
  channel: string | null; // mobile_money | card | bank | ussd …
  providerRef: string | null;
  paidAt: string | null;
  gatewayResponse: string | null;
  raw: Record<string, any>;
};

export type VerifyOutcome =
  | { found: false; reason: 'not_found' | 'unreachable'; message?: string }
  | { found: true; tx: VerifiedTransaction };

/** Server-side verification — the ONLY source of truth for completing a sale. */
export async function verifyTransaction(reference: string): Promise<VerifyOutcome> {
  const res = await paystackCall(`/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' });
  if (!res.ok) {
    if (res.httpStatus === 404) return { found: false, reason: 'not_found', message: 'Payment request was not received by Paystack.' };
    // 5xx / timeout / network failure — inconclusive: keep pending, retry later.
    return { found: false, reason: 'unreachable', message: res.message };
  }
  const d = res.data;
  return {
    found: true,
    tx: {
      found: true,
      status: String(d.status ?? '').toLowerCase(),
      amount: Number(d.amount ?? 0),
      currency: String(d.currency ?? '').toUpperCase(),
      reference: String(d.reference ?? reference),
      channel: d.channel ? String(d.channel) : null,
      providerRef: d.id != null ? String(d.id) : null,
      paidAt: d.paid_at ? String(d.paid_at) : (d.transaction_date ? String(d.transaction_date) : null),
      gatewayResponse: d.gateway_response ? String(d.gateway_response) : null,
      raw: d,
    },
  };
}

/** Initiate a refund. Paystack returns `pending` — NEVER report processed until confirmed. */
export async function createRefund(p: { providerRefOrReference: string; amountPesewas?: number }): Promise<{ refundId: string; status: string }> {
  const res = await paystackCall('/refund', {
    method: 'POST',
    body: {
      transaction: p.providerRefOrReference,
      ...(p.amountPesewas ? { amount: toPaystackAmount(p.amountPesewas) } : {}),
    },
  });
  if (!res.ok) throw new ApiError(502, 'PAYSTACK_ERROR', res.message);
  const refundId = res.data.id != null ? String(res.data.id) : '';
  if (!refundId) throw new ApiError(502, 'PAYSTACK_ERROR', 'Paystack did not return a refund id.');
  return { refundId, status: String(res.data.status ?? 'pending') };
}

/** Check a refund with the provider — the only way to confirm it processed. */
export async function checkRefund(refundId: string): Promise<{ status: string } | null> {
  const res = await paystackCall(`/refund/${encodeURIComponent(refundId)}`, { method: 'GET' });
  if (!res.ok) return null; // inconclusive — keep our last known status
  return { status: String(res.data.status ?? 'pending').toLowerCase() };
}

/** Unique payment reference per attempt (charset restricted to what Paystack allows). */
export function buildPaymentReference(saleCode: string): string {
  const safeCode = saleCode.replace(/[^A-Za-z0-9.=]/g, '');
  const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `PSK-${safeCode}-${rand}`;
}
