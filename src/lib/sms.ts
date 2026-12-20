// Repent Enterprise — pluggable SMS gateway (customer order updates + staff
// transaction alerts). Developed and Powered by KINGSTECH PLC.
//
// DESIGN (mirrors the honest SMTP/Paystack adapter boundaries):
//   - Configured ONLY when SMS_API_KEY + SMS_SENDER_ID are both set — until
//     then sendSms() reports the honest NOT_CONFIGURED and NOTHING is sent
//     (and nothing pretends to be sent).
//   - Provider: the Arkesel v2 shape (Ghana's most common bulk-SMS API) —
//     POST {sender, message, recipients:[…]} with an `api-key` header. Any
//     Arkesel-shaped gateway can be pointed at instead via the optional
//     SMS_API_URL override (e.g. a Hubtel/MNotify proxy or a self-hosted
//     relay that speaks the same JSON contract).
//   - Amounts of personal data: a phone number + the message text, nothing
//     else — no PII is ever attached to gateway calls beyond delivery needs.
//   - Never throws: callers get a typed result and record it honestly
//     (audit rows); the business flow NEVER fails because an SMS could not
//     be delivered.
import { normalizeGhanaPhone } from '@/lib/paystack';

const DEFAULT_SMS_ENDPOINT = 'https://sms.arkesel.com/api/v2/sendsms';
const SMS_TIMEOUT_MS = 10_000;
const MAX_MESSAGE_CHARS = 400; // ~2.5 segments — lifecycle SMS are far shorter by design

export function smsApiKey(): string | null {
  const key = process.env.SMS_API_KEY?.trim();
  return key && key.length > 5 ? key : null;
}

export function smsSenderId(): string | null {
  const id = process.env.SMS_SENDER_ID?.trim();
  return id && id.length > 0 ? id : null;
}

/** The single gate for every SMS send — honest until credentials exist. */
export function smsConfigured(): boolean {
  return smsApiKey() !== null && smsSenderId() !== null;
}

export function smsMissingVars(): string[] {
  return ['SMS_API_KEY', 'SMS_SENDER_ID'].filter((v) => !(process.env[v] && process.env[v].trim() !== ''));
}

export type SmsResult = {
  status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'INVALID_PHONE';
  error?: string;
  /** the normalized recipient actually used (or null when nothing was sent) */
  recipient?: string | null;
};

/** Send one SMS to one Ghana-format phone. Never throws. */
export async function sendSms(opts: { to: string; message: string }): Promise<SmsResult> {
  const recipient = normalizeGhanaPhone(opts.to ?? '');
  if (!recipient) return { status: 'INVALID_PHONE', recipient: null };
  if (!smsConfigured()) return { status: 'NOT_CONFIGURED', recipient };
  const message = (opts.message ?? '').slice(0, MAX_MESSAGE_CHARS);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SMS_TIMEOUT_MS);
    try {
      const res = await fetch(process.env.SMS_API_URL?.trim() || DEFAULT_SMS_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': smsApiKey()! },
        body: JSON.stringify({ sender: smsSenderId(), message, recipients: [recipient] }),
        signal: controller.signal,
      });
      const body = await res.text().catch(() => '');
      if (!res.ok) {
        // Arkesel-shaped gateways answer non-2xx with a JSON message — keep a
        // short, honest slice of it for the audit row.
        let reason = '';
        try {
          const j = JSON.parse(body);
          reason = String(j?.message ?? '');
        } catch {
          reason = body;
        }
        return { status: 'FAILED', error: `HTTP ${res.status}${reason ? `: ${reason.slice(0, 180)}` : ''}`, recipient };
      }
      return { status: 'SENT', recipient };
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    return {
      status: 'FAILED',
      error: err?.name === 'AbortError' ? `Timed out after ${SMS_TIMEOUT_MS / 1000}s.` : String(err?.message ?? err).slice(0, 200),
      recipient,
    };
  }
}
