// Repent Enterprise — pluggable SMS gateway (customer order updates + staff
// transaction alerts). Developed and Powered by KINGSTECH PLC.
//
// DESIGN (mirrors the honest SMTP/Paystack adapter boundaries):
//   - Configured ONLY when SMS_API_KEY + SMS_SENDER_ID are both set — until
//     then sendSms() reports the honest NOT_CONFIGURED and NOTHING is sent
//     (and nothing pretends to be sent).
//   - Provider: Arkesel v2 (the adapter in src/lib/comms/arkesel.ts follows
//     the OFFICIAL OpenAPI spec — send/balance/reports/OTP). Any
//     Arkesel-shaped gateway can be pointed at instead via the optional
//     SMS_API_URL override (honoured as a full endpoint URL).
//   - E.164: recipients are normalized into the Arkesel wire format
//     (233XXXXXXXXX) before any call — local 0…, +233… and 233… all work.
//   - Amounts of personal data: a phone number + the message text, nothing
//     else — no PII is ever attached to gateway calls beyond delivery needs.
//   - Never throws: callers get a typed result and record it honestly
//     (audit rows); the business flow NEVER fails because an SMS could not
//     be delivered.
//   - Task 81: durable delivery now goes through the SmsMessage outbox
//     (src/lib/comms/engine.ts); this direct adapter is the thin send path
//     the worker and legacy test routes use.
import { arkeselSend, arkeselApiKey, arkeselSenderId } from '@/lib/comms/arkesel';
import { toArkeselE164 } from '@/lib/comms/types';

export const DEFAULT_SMS_ENDPOINT = 'https://sms.arkesel.com/api/v2/sms/send'; // current documented v2 path

export function smsApiKey(): string | null {
  return arkeselApiKey();
}

export function smsSenderId(): string | null {
  return arkeselSenderId();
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
  /** the E.164 recipient actually used (or null when nothing was sent) */
  recipient?: string | null;
  /** the Arkesel message UUID, when the gateway returned one — delivery-report key */
  providerRef?: string | null;
  /** terminal failures (auth/balance/validation) should not be blind-retried */
  retryable?: boolean;
};

/** Send one SMS to one Ghana-format phone (E.164-normalized). Never throws. */
export async function sendSms(opts: { to: string; message: string }): Promise<SmsResult> {
  const recipient = toArkeselE164(opts.to ?? '');
  if (!recipient) return { status: 'INVALID_PHONE', recipient: null };
  if (!smsConfigured()) return { status: 'NOT_CONFIGURED', recipient };
  const message = (opts.message ?? '').slice(0, 400); // ~2.5 segments — lifecycle SMS stay short

  const result = await arkeselSend({ recipients: [recipient], message });
  if (result.status === 'SENT') {
    const match = result.messageIds.find((m) => m.recipient.replace(/^\+/, '') === recipient);
    return { status: 'SENT', recipient, providerRef: match?.id ?? null };
  }
  if (result.error === 'NOT_CONFIGURED') return { status: 'NOT_CONFIGURED', recipient };
  if (result.error === 'NO_RECIPIENTS') return { status: 'INVALID_PHONE', recipient };
  return {
    status: 'FAILED',
    recipient,
    error: result.error,
    retryable: result.failureKind === 'RETRYABLE',
  };
}
