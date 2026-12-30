// Repent Enterprise — unified communication layer: shared types, honest status
// catalog and small pure helpers used by the engine, the routes and the UI.
// Developed and Powered by KINGSTECH PLC.
//
// Task 81 (master SMS/email upgrade): SMS and email keep their own providers,
// credentials and delivery mechanics, but share ONE orchestration layer —
// the durable SmsMessage/EmailMessage outbox (enqueue → bounded worker with
// exponential-backoff retries → honest per-message delivery history).
// REPENT ENTERPRISE owns and funds both provider accounts; the system only
// records usage and clearly-labelled cost ESTIMATES.

// ---------------------------------------------------------------------------
// Event categories (the eight automated categories + supporting sends)
// ---------------------------------------------------------------------------
export const COMMS_CATEGORIES = [
  'SALE_RECEIPT',      // 1 — POS sale completed → customer receipt (SMS/email/PDF)
  'PAYMENT_CONFIRMED',  // 2 — credit repayment recorded → confirmation + balance
  'CREDIT_REMINDER',    // 3 — upcoming-due / overdue credit reminders
  'ORDER_LIFECYCLE',    // 4 — online order placed/confirmed/ready/completed/cancelled
  'STAFF_ALERT',        // 5 — inventory alerts routed through notify()
  'BIRTHDAY',           // 6 — automated birthday greetings (marketing consent)
  'CAMPAIGN',           // 7 — coordinated SMS/email promotional campaigns
  'DIGEST',             // the daily sales digest pushes
  'TEST',               // admin test deliveries
  'OTP',                // Arkesel OTP verification traffic
] as const;
export type CommsCategory = (typeof COMMS_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<string, string> = {
  SALE_RECEIPT: 'Sales receipt',
  PAYMENT_CONFIRMED: 'Payment confirmation',
  CREDIT_REMINDER: 'Credit reminder',
  ORDER_LIFECYCLE: 'Order update',
  STAFF_ALERT: 'Staff alert',
  BIRTHDAY: 'Birthday greeting',
  CAMPAIGN: 'Campaign',
  DIGEST: 'Daily digest',
  TEST: 'Test delivery',
  OTP: 'OTP',
};

// ---------------------------------------------------------------------------
// Message lifecycle — one honest vocabulary for BOTH channels
// ---------------------------------------------------------------------------
export const MESSAGE_STATUSES = [
  'QUEUED',           // durably accepted, waiting for its turn (possibly scheduled)
  'SENDING',          // claimed by a worker right now
  'RETRYING',         // failed attempt(s) — exponential backoff pending
  'SENT',             // the provider ACCEPTED the message (SMTP accepted / Arkesel 200)
  'DELIVERED',        // only ever set from a real provider delivery report (SMS)
  'FAILED',           // terminal provider rejection (auth/balance/validation) — no auto-retry
  'DEAD',             // retried past MAX_ATTEMPTS — needs manual Retry
  'NOT_CONFIGURED',   // the channel has no credentials at attempt time — nothing sent
  'INVALID_PHONE',    // not a normalizable Ghana number
  'SKIPPED_CONSENT',  // marketing send suppressed — no marketing consent on file
  'CANCELLED',        // cancelled by an admin while queued
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const STATUS_TONES: Record<string, 'slate' | 'green' | 'amber' | 'rose' | 'sky' | 'navy' | 'gold'> = {
  QUEUED: 'slate',
  SENDING: 'sky',
  RETRYING: 'amber',
  SENT: 'green',
  DELIVERED: 'green',
  FAILED: 'rose',
  DEAD: 'rose',
  NOT_CONFIGURED: 'amber',
  INVALID_PHONE: 'rose',
  SKIPPED_CONSENT: 'slate',
  CANCELLED: 'slate',
};

export const STATUS_LABELS: Record<string, string> = {
  QUEUED: 'Queued',
  SENDING: 'Sending',
  RETRYING: 'Retrying',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  DEAD: 'Dead-letter',
  NOT_CONFIGURED: 'Not configured',
  INVALID_PHONE: 'Invalid phone',
  SKIPPED_CONSENT: 'Skipped (consent)',
  CANCELLED: 'Cancelled',
};

// Retry policy: 4 attempts total, exponential backoff 1m → 5m → 25m → 2h.
// Bounded and serverless-friendly: state lives in the DB, never in memory.
export const SMS_MAX_ATTEMPTS = 4;
export const EMAIL_MAX_ATTEMPTS = 4;
export const RETRY_BACKOFF_MS = [60_000, 5 * 60_000, 25 * 60_000, 2 * 60 * 60_000];
/** A worker that dies mid-send may re-claim after this long (crash recovery). */
export const SENDING_STALE_MS = 5 * 60_000;

export const SMS_MAX_CHARS = 400; // ~2.5 segments — lifecycle SMS stay short by design
export const EMAIL_BODY_SNAPSHOT_MAX = 4000;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // per email, builder-enforced

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const COMMS_EMAIL_RE = EMAIL_RE;

export function isValidEmail(raw: string | null | undefined): boolean {
  return Boolean(raw && EMAIL_RE.test(String(raw).trim().toLowerCase()));
}

/** Estimated GSM segments for a message body (usage reporting only). */
export function smsSegments(message: string): number {
  const len = (message ?? '').length;
  return Math.max(1, Math.ceil(len / 160));
}

/**
 * E.164 without the '+' prefix — the exact Arkesel wire format (233241234567).
 * Accepts local 024…, +233…, 233… inputs. Ghana market scope, like the rest
 * of the stack (normalizeGhanaPhone stays the storage/UI convention).
 */
export function toArkeselE164(raw: string): string | null {
  const local = normalizeLocal(raw);
  return local ? `233${local.slice(1)}` : null;
}

function normalizeLocal(raw: string): string | null {
  const digits = String(raw ?? '').replace(/[\s\-()]/g, '');
  if (/^\+233\d{9}$/.test(digits)) return `0${digits.slice(4)}`;
  if (/^233\d{9}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^0\d{9}$/.test(digits)) return digits;
  return null;
}

/** {{placeholder}} substitution — unknown tokens render as empty, never crash. */
export function renderTemplate(body: string, vars: Record<string, string | number | null | undefined>): string {
  return String(body ?? '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, key: string) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

/** All placeholders actually used by a template body (for editor help). */
export function templatePlaceholders(body: string): string[] {
  const out = new Set<string>();
  for (const m of String(body ?? '').matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) out.add(m[1]);
  return [...out];
}

/** Ghana date key (UTC+0) — the org's market timezone, like the digest. */
export function commsDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Renders GHS amounts consistently with the rest of the stack (pesewas → GH₵ x.yz). */
export function commsMoney(minor: number | null | undefined, symbol = 'GH₵'): string {
  const v = Math.round(Number(minor ?? 0));
  return `${symbol} ${(v / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
