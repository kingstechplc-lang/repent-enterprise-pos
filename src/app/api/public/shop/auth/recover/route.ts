// Repent Enterprise — PUBLIC password-recovery request API (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// HONEST about every outcome (the email boundary is never faked):
//   - SMTP configured + account exists: a single-use 30-minute reset token is
//     minted (sha256-hashed at rest) and the reset link is emailed. The
//     response NEVER reveals whether the email belongs to an account —
//     SENT and unknown-email return the same generic message.
//   - SMTP NOT configured: honest EMAIL_NOT_CONFIGURED — a platform state, the
//     same for every visitor; the customer is told to contact the shop.
//   - The reset link points at the ORIGIN THE CUSTOMER IS BROWSING FROM, so no
//     environment guesswork — on the future shop host it is the clean /reset.
//   - Throttled by the shared per-IP auth budget (default 10 / 10 min).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { isFormRequest, readFormOrJson, shopPath, shopRedirect } from '@/lib/ecommerce/public-form';
import { requestPasswordReset } from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  email: z.string().trim().min(3).max(160),
});

const GENERIC_SENT = 'If that email belongs to an account on this shop, a password reset link has been sent. It expires in 30 minutes.';

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not available right now.');

  await enforcePublicAction('public.shop.auth', publicClientIp(req));

  const resetLink = (token: string) =>
    `${req.nextUrl.origin}${shopPath(req, '/shop/reset')}?token=${token}`;

  const outcome = await requestPasswordReset(org.id, input.email, resetLink);

  if (outcome === 'NOT_CONFIGURED') {
    const message =
      'Email delivery is not configured on this shop yet — we cannot send reset emails. Please call or visit the shop to reset your password.';
    if (isForm) return shopRedirect(req, '/shop/recover', { err: message });
    throw new ApiError(503, 'EMAIL_NOT_CONFIGURED', message);
  }

  // SENT or NO_ACCOUNT — identical, honest, non-enumerating response.
  if (isForm) return shopRedirect(req, '/shop/recover', { sent: '1' });
  return NextResponse.json({ ok: true, data: { message: GENERIC_SENT } });
});
