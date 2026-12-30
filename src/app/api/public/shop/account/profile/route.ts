// Repent Enterprise — PUBLIC account profile API (e-commerce Stage 4, session).
// Developed and Powered by KINGSTECH PLC.
//
// Signed-in storefront customers update their display name / phone (the
// checkout prefill source). Email is the identity and never changes here.
// JSON → { customer }; form → 303 PRG back to /shop/account with ?saved=profile
// or an honest ?err= banner. Session + org scoping: the cookie's customer
// must belong to THIS org (checked on every read).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';
import { shopCustomerFromRequest, updateShopCustomerProfile } from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(40).optional().nullable(),
  // Task 81 — optional birthday (consent-gated birthday greeting)
  birthday: z.union([z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Birthday must be a YYYY-MM-DD date.'), z.literal(''), z.null()]).optional().nullable(),
});

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  const isForm = isFormRequest(req);
  const raw = await readFormOrJson(req, ctx.body as Record<string, unknown> | undefined);
  const input = validate(bodySchema, raw);

  const org = await resolvePublicOrg();
  if (!org) throw new ApiError(404, 'SHOP_NOT_FOUND', 'No shop is available.');

  const customer = await shopCustomerFromRequest(req, org.id);
  if (!customer) {
    if (isForm) return shopRedirect(req, '/shop/login', { next: 'account' });
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to manage your account.');
  }

  try {
    const updated = await updateShopCustomerProfile(org.id, customer.id, {
      name: input.name,
      phone: raw.phone ?? null,
      ...(input.birthday !== undefined ? { birthday: input.birthday ? new Date(`${input.birthday}T00:00:00.000Z`) : null } : {}),
    });
    if (isForm) return shopRedirect(req, '/shop/account', { saved: 'profile' });
    return NextResponse.json({ ok: true, data: { customer: updated } });
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, '/shop/account', { err: err.message });
    }
    throw err;
  }
});
