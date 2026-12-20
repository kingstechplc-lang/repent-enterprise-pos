// Repent Enterprise — PUBLIC password reset completion API (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Completes a recovery with the emailed single-use token:
//   - Token shape-checked, expiry + single-use enforced (usedAt), org-checked.
//   - Sets the new scrypt password hash and revokes EVERY session of the
//     account (a reset means the old devices are untrusted).
//   - JSON → ok; form → 303 PRG to /shop/login?reset=1 (an honest banner
//     invites the customer to sign in with the new password).
//   - Throttled by the shared per-IP auth budget.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';
import { resetShopCustomerPassword } from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  token: z.string().trim().min(16).max(128),
  password: z.string().min(1).max(128),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');

  await enforcePublicAction('public.shop.auth', publicClientIp(req));

  try {
    await resetShopCustomerPassword(org.id, input.token, input.password);
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, '/shop/reset', { err: err.message, token: input.token });
    }
    throw err;
  }

  if (isForm) return shopRedirect(req, '/shop/login', { reset: '1' });
  return NextResponse.json({ ok: true, data: { reset: true } });
});
