// Repent Enterprise — PUBLIC account password change API (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Signed-in password change: verifies the CURRENT password, sets the new scrypt
// hash and revokes every session of the account (the same trust rule as a
// reset — old devices are signed out). The current browser session dies too,
// so the form path redirects to /shop/login?reset=1 with an honest banner.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';
import { changeShopCustomerPassword, shopCustomerFromRequest } from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(1).max(128),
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
    await changeShopCustomerPassword(org.id, customer.id, input.currentPassword, input.newPassword);
    // Every session (including this one) is revoked — sign back in.
    if (isForm) return shopRedirect(req, '/shop/login', { reset: '1' });
    return NextResponse.json({ ok: true, data: { changed: true, signedOut: true } });
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, '/shop/account', { err: err.message });
    }
    throw err;
  }
});
