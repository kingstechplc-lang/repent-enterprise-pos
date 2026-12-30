// Repent Enterprise — SMTP email delivery (nodemailer).
// Developed and Powered by KINGSTECH PLC.
//
// HONEST BOUNDARY: email works ONLY when the SMTP_* environment variables are
// configured (env, or the encrypted Integrations store injected by the shared
// route() wrapper). With no credentials, every send returns NOT_CONFIGURED —
// the system never pretends an email was sent.
//
// HONEST DELIVERY: plain SMTP has no delivery reports. An email the server
// ACCEPTED is SENT — never DELIVERED; the comms layer only sets DELIVERED
// from a real provider delivery report.
//
// Environment contract (see .env.example):
//   SMTP_HOST   SMTP server hostname, e.g. smtp.zoho.com
//   SMTP_PORT   TLS port (587) or implicit-TLS port (465)
//   SMTP_USER   mailbox username (usually the full address)
//   SMTP_PASS   mailbox password / app password
//   SMTP_FROM   optional From header (defaults to SMTP_USER)
//   SMTP_FROM_NAME optional sender DISPLAY name ("Repent Enterprise")
//   SMTP_REPLY_TO   optional Reply-To header
//   SMTP_SECURE optional: 'true' forces implicit TLS regardless of port
import nodemailer from 'nodemailer';

export type EmailStatus = 'SENT' | 'FAILED' | 'NOT_CONFIGURED';

export type EmailAttachment = {
  filename: string;
  /** raw bytes — built server-side at send time, never from client input */
  content: Buffer;
  contentType?: string;
};

export type EmailResult = {
  status: EmailStatus;
  /** host actually used, for honest status reporting (null when unconfigured) */
  host: string | null;
  from: string | null;
  accepted: string[];
  rejected: string[];
  /** SMTP message id, when the server returns one (weak providerRef) */
  messageId?: string | null;
  error?: string;
};

export function smtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
    process.env.SMTP_PORT?.trim() &&
    process.env.SMTP_USER?.trim() &&
    process.env.SMTP_PASS?.trim(),
  );
}

export function smtpFromAddress(): string {
  return process.env.SMTP_FROM?.trim() || process.env.SMTP_USER || '';
}

/** `"Display name" <address>` — the sender line customers actually see. */
export function smtpFromHeader(): string {
  const addr = smtpFromAddress();
  const name = process.env.SMTP_FROM_NAME?.trim();
  if (!name || !addr) return addr;
  return `"${name.replace(/["\\]/g, '')}" <${addr}>`;
}

export function smtpReplyTo(): string | null {
  const r = process.env.SMTP_REPLY_TO?.trim();
  return r && r.length > 0 ? r : null;
}

function buildTransporter() {
  const host = process.env.SMTP_HOST!.trim();
  const port = parseInt(process.env.SMTP_PORT!.trim(), 10);
  const secure = process.env.SMTP_SECURE?.trim() === 'true' || port === 465;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user: process.env.SMTP_USER!.trim(), pass: process.env.SMTP_PASS! },
    // Serverless guard: never hang the request on a dead SMTP server.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

/**
 * Sends an email to the given recipients. NEVER THROWS — failures are
 * returned as { status: 'FAILED', error } so callers can record an honest
 * outcome instead of crashing the surrounding business flow. Supports an
 * optional replyTo and server-built attachments (validated by the caller;
 * see comms/engine.ts for the size/type budget).
 */
export async function sendEmail(opts: {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string | null;
  attachments?: EmailAttachment[];
}): Promise<EmailResult> {
  if (!smtpConfigured()) {
    return { status: 'NOT_CONFIGURED', host: null, from: null, accepted: [], rejected: [] };
  }
  const to = opts.to.filter((a) => a.trim() !== '');
  if (to.length === 0) {
    return { status: 'FAILED', host: null, from: null, accepted: [], rejected: [], error: 'No recipients supplied.' };
  }
  try {
    const transporter = buildTransporter();
    const info = await transporter.sendMail({
      from: smtpFromHeader(),
      to,
      subject: opts.subject,
      text: opts.text,
      html: opts.html ?? undefined,
      replyTo: opts.replyTo ?? smtpReplyTo() ?? undefined,
      ...(opts.attachments && opts.attachments.length > 0
        ? {
            attachments: opts.attachments.slice(0, 5).map((a) => ({
              filename: a.filename.slice(0, 120),
              content: a.content,
              contentType: a.contentType ?? 'application/octet-stream',
            })),
          }
        : {}),
    });
    return {
      status: info.accepted && info.accepted.length > 0 ? 'SENT' : 'FAILED',
      host: process.env.SMTP_HOST!.trim(),
      from: smtpFromAddress(),
      accepted: info.accepted ?? [],
      rejected: info.rejected ?? [],
      messageId: typeof info.messageId === 'string' ? info.messageId.slice(0, 200) : null,
      error: info.accepted && info.accepted.length > 0 ? undefined : 'SMTP server accepted no recipients.',
    };
  } catch (err: any) {
    return {
      status: 'FAILED',
      host: process.env.SMTP_HOST?.trim() ?? null,
      from: null,
      accepted: [],
      rejected: [],
      error: err?.message ? String(err.message).slice(0, 400) : 'Unknown SMTP error.',
    };
  }
}

/** Renders a simple branded email envelope (KINGSTECH credit, org colors kept neutral). */
export function emailEnvelope(orgName: string, title: string, bodyHtml: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f4f5f7;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e3e6ea;">
        <tr><td style="background:#0f2447;padding:18px 24px;">
          <p style="margin:0;color:#ffffff;font-size:16px;font-weight:600;font-family:Arial,Helvetica,sans-serif;">${esc(orgName)}</p>
          <p style="margin:2px 0 0;color:#d9c46a;font-size:11px;font-family:Arial,Helvetica,sans-serif;">POS &amp; Retail Management System</p>
        </td></tr>
        <tr><td style="padding:24px;font-family:Arial,Helvetica,sans-serif;">
          <h2 style="margin:0 0 12px;font-size:17px;color:#1a2433;">${esc(title)}</h2>
          <div style="font-size:14px;color:#33415c;line-height:1.6;">${bodyHtml}</div>
        </td></tr>
        <tr><td style="padding:14px 24px;background:#f8f9fb;font-size:11px;color:#7c8698;font-family:Arial,Helvetica,sans-serif;">
          Sent automatically by ${esc(orgName)} &middot; Developed and Powered by <span style="color:#b3942a;font-weight:600;">KINGSTECH PLC</span>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}
