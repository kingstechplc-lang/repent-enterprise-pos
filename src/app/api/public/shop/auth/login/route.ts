// Repent Enterprise — PUBLIC customer login API (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Signs a storefront customer into an org-scoped session cookie (shop_session):
//   - JSON (JS on): { ok, data: { customer } } + Set-Cookie.
//   - urlencoded (JS off): 303 PRG to the `next` page (whitelisted: account |
//     checkout | cart, default account) or back to /shop/login with ?err=.
//   - Same honest message for unknown email and wrong password — no account
//     oracle. Per-ACCOUNT lockout: 5 failures in 15 minutes freeze the email
//     (counted in the PublicAction ledger under a hashed key — no personal
//     data at rest), plus the shared per-IP auth budget.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';
import { loginShopCustomer, setShopSessionCookie } from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  email: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(128),
  next: z.string().trim().max(30).optional().nullable(),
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
    const { customer, token } = await loginShopCustomer(
      org.id,
      input.email,
      input.password,
      ctx.ip,
      req.headers.get('user-agent') ?? undefined
    );

    const next =
      input.next === 'checkout' ? '/shop/checkout'
      : input.next === 'cart' ? '/shop/cart'
      : input.next === 'notifications' ? '/shop/notifications' // Task 60 — the bell's sign-in path
      : '/shop/account';
    if (isForm) {
      const res = shopRedirect(req, next);
      setShopSessionCookie(res, token);
      return res;
    }
    const res = NextResponse.json({ ok: true, data: { customer } });
    setShopSessionCookie(res as NextResponse, token);
    return res;
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      // Bounce back to the sign-in page, preserving a whitelisted `next` target
      // so the customer still lands on checkout after signing in.
      return shopRedirect(req, '/shop/login', {
        err: err.message,
        next: input.next === 'checkout' || input.next === 'cart' || input.next === 'notifications' ? input.next : undefined,
      });
    }
    throw err;
  }
});
