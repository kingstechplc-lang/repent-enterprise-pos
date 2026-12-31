// Repent Enterprise — public one-click email unsubscribe (Task 81): the
// stateless HMAC token in every marketing email lands here. GET shows a
// brand-styled confirm page (no session, no JS), POST flips the MARKETING
// consent OFF in the same ledger campaigns consult - for newsletter
// recipients (Task 84) that is the SiteSubscriber opt-out stamp. Rate-limited.
// Developed and Powered by KINGSTECH PLC.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { verifyUnsubscribeToken, revokeMarketingConsent } from '@/lib/comms/unsubscribe';
import { enforceRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

function page(orgName: string, body: string, confirmToken?: string): Response {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="robots" content="noindex"/><title>Unsubscribe — ${esc(orgName)}</title></head>
<body style="margin:0;padding:0;background:#eef0f4;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f4;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e5ea;">
      <tr><td style="background:#0f2447;padding:20px 26px;">
        <p style="margin:0;color:#ffffff;font-size:18px;font-weight:700;">${esc(orgName)}</p>
        <p style="margin:3px 0 0;color:#d9c46a;font-size:10px;text-transform:uppercase;letter-spacing:1.4px;">Email preferences</p>
      </td></tr>
      <tr><td style="height:3px;background:#d9c46a;">&nbsp;</td></tr>
      <tr><td style="padding:26px 28px;font-size:14px;color:#33415c;line-height:1.6;">${body}</td></tr>
      <tr><td style="padding:14px 28px;border-top:1px solid #eef0f4;font-size:11px;color:#98a1b0;">Developed and Powered by <span style="color:#b3942a;font-weight:600;">KINGSTECH PLC</span></td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  return new NextResponse(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

async function renderFor(token: string, confirmed: boolean): Promise<Response> {
  const target = await verifyUnsubscribeToken(token);
  if (!target) {
    return page('Repent Enterprise', '<p style="margin:0 0 10px;"><b>This unsubscribe link is not valid or has expired.</b></p><p style="margin:0;">Please contact the shop directly to be removed from marketing lists, or use a recent email.</p>');
  }
  const org = await db.organization.findUnique({ where: { id: target.orgId }, select: { name: true, phone: true, email: true } });
  const orgName = org?.name ?? 'Repent Enterprise';
  // Task 84 - newsletter subscribers came from the website form, not an
  // account, so the copy points them back to the site (not an account page).
  const isNewsletter = target.kind === 'SUBSCRIBER';
  if (confirmed) {
    return page(orgName, isNewsletter
      ? `<p style="margin:0 0 10px;"><b>You are unsubscribed.</b></p><p style="margin:0 0 10px;">You will receive no more marketing emails from ${orgName}.</p><p style="margin:0;">Changed your mind? Opt back in any time from the newsletter box on our website.</p>`
      : `<p style="margin:0 0 10px;"><b>You are unsubscribed.</b></p><p style="margin:0 0 10px;">You will receive no more marketing emails from ${orgName}. Your order and account notifications are unaffected.</p><p style="margin:0;">Changed your mind? Opt back in from your account page or tell us the next time you shop.</p>`);
  }
  const form = `<form method="post" action="/api/public/shop/unsubscribe" style="margin:14px 0 0;">
    <input type="hidden" name="token" value="${token.replace(/"/g, '&quot;')}"/>
    <button type="submit" style="background:#0f2447;color:#ffffff;border:0;border-radius:8px;padding:11px 22px;font-size:14px;font-weight:600;cursor:pointer;">Confirm unsubscribe</button>
  </form>`;
  return page(orgName, isNewsletter
    ? `<p style="margin:0 0 10px;">You are about to stop receiving <b>marketing emails</b> from ${orgName} - the newsletter you subscribed to on our website.</p>${form}`
    : `<p style="margin:0 0 10px;">You are about to stop receiving <b>marketing emails</b> from ${orgName}.</p><p style="margin:0 0 6px;">Transaction emails (receipts, order updates, payment confirmations) are unaffected.</p>${form}`);
}

export async function GET(req: NextRequest) {
  const verdict = enforceRateLimit(req, 'public.shop.read', 60);
  if (!verdict.allowed) return new NextResponse('Too many requests.', { status: 429 });
  const token = req.nextUrl.searchParams.get('token') ?? '';
  return renderFor(token, false);
}

export async function POST(req: NextRequest) {
  const verdict = enforceRateLimit(req, 'public.shop.write', 30);
  if (!verdict.allowed) return new NextResponse('Too many requests.', { status: 429 });
  let token = '';
  const contentType = req.headers.get('content-type') ?? '';
  try {
    if (contentType.includes('application/json')) {
      const body = await req.json().catch(() => ({}));
      token = String((body as Record<string, unknown>)?.token ?? '');
    } else {
      const form = await req.formData().catch(() => null);
      token = String(form?.get('token') ?? '');
    }
  } catch {
    token = '';
  }
  const target = await verifyUnsubscribeToken(token);
  if (!target) return renderFor(token, false);
  await revokeMarketingConsent(target.orgId, { kind: target.kind, id: target.id });
  return renderFor(token, true);
}
