// Repent Enterprise — PUBLIC customer registration API (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Creates an ORG-SCOPED storefront account (email identity, scrypt password —
// the same KDF as staff) and signs the customer in immediately:
//   - JSON (JS on): { ok, data: { customer } } + Set-Cookie shop_session.
//   - urlencoded (JS off): 303 PRG to /shop/account (success, cookie rides the
//     redirect) or back to /shop/register with an honest ?err= banner.
//   - Guest orders placed earlier with the same email are CLAIMED — the new
//     account starts with its full history.
//   - Throttled by the DB-backed PublicAction ledger (public.shop.auth bucket,
//     default 10 / 10 min per IP — all auth endpoints share the budget).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { publicClientIp } from '@/lib/rate-limit';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { enforcePublicAction } from '@/lib/ecommerce/public-limit';
import { isFormRequest, readFormOrJson, shopRedirect, formFlag } from '@/lib/ecommerce/public-form';
import { registerShopCustomer, setShopSessionCookie } from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().min(3).max(160),
  phone: z.string().trim().max(40).optional().nullable(),
  password: z.string().min(1).max(128),
  // Task 81 — optional birthday (consent-gated birthday greeting)
  birthday: z.union([z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be a YYYY-MM-DD date.'), z.literal(''), z.null()]).optional().nullable(),
  // Stage 8 (audit §17.8): optional, explicit, never-defaulted marketing
  // opt-in — the registration box is the only source of this flag (formFlag
  // normalises the JS-on boolean and the JS-off 'on' checkbox value).
  marketing: z.union([z.string(), z.boolean()]).optional().nullable(),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');
  const config = await getShopConfig(org.id);
  if (!config.enabled) throw new ApiError(403, 'SHOP_DISABLED', 'The online shop is not accepting new accounts right now.');

  // DB-backed, cross-instance auth budget (shared by register/login/recover/reset).
  await enforcePublicAction('public.shop.auth', publicClientIp(req));

  try {
    const { customer, token } = await registerShopCustomer(
      org.id,
      {
        name: input.name,
        email: input.email,
        phone: raw.phone ?? null,
        password: input.password,
        marketing: formFlag(input.marketing as string | boolean | undefined),
        ...(input.birthday ? { birthday: new Date(`${input.birthday}T00:00:00.000Z`) } : {}),
      },
      ctx.ip,
      req.headers.get('user-agent') ?? undefined
    );

    if (isForm) {
      const res = shopRedirect(req, '/shop/account');
      setShopSessionCookie(res, token);
      return res;
    }
    const res = NextResponse.json({ ok: true, data: { customer } });
    setShopSessionCookie(res as NextResponse, token);
    return res;
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, '/shop/register', { err: err.message });
    }
    throw err;
  }
});
