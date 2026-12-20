// Repent Enterprise — PUBLIC account deletion API (e-commerce Stage 8,
// audit §17.8 — Ghana Data Protection Act, 2012 (843) right to erasure).
// Developed and Powered by KINGSTECH PLC.
//
// The customer-initiated "delete my account" path, announced honestly in the
// storefront privacy notice (/shop/privacy):
//   - Session-gated (the cookie's customer, org-scoped — same guard as the
//     profile/password endpoints) AND typed-confirmation-gated: the body must
//     carry confirm=DELETE, so an accidental click can never erase an account.
//   - Erases the account row HARD: sessions + saved addresses + consent rows
//     cascade away, every active sign-in dies instantly. Placed orders
//     survive on their own immutable contact snapshots with the account link
//     SetNull'd — transaction records are retained for accounting/VAT, which
//     the notice states plainly.
//   - The audit trail records only the internal id + reason (no PII).
//   - JSON → { ok }; form (JS-off account page) → 303 to /shop/login with a
//     ?deleted=1 banner the sign-in page renders honestly.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { route, validate, ApiError } from '@/lib/api';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { isFormRequest, readFormOrJson, shopRedirect } from '@/lib/ecommerce/public-form';
import {
  clearShopSessionCookie,
  deleteShopCustomer,
  shopCustomerFromRequest,
} from '@/lib/ecommerce/customers';

const bodySchema = z.object({
  action: z.literal('delete'),
  confirm: z.string().trim(),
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

  if (input.confirm !== 'DELETE') {
    const msg = 'Please type DELETE in the box to confirm you want your account erased.';
    if (isForm) return shopRedirect(req, '/shop/account', { err: msg });
    throw new ApiError(400, 'CONFIRM_REQUIRED', msg);
  }

  try {
    await deleteShopCustomer(org.id, customer.id);
  } catch (err) {
    if (err instanceof ApiError && isForm) {
      return shopRedirect(req, '/shop/account', { err: err.message });
    }
    throw err;
  }

  // The session rows are gone with the cascade — clear the cookie too so this
  // browser lands on a clean sign-in page, not a dead-cookie loop.
  if (isForm) {
    const res = shopRedirect(req, '/shop/login', { deleted: '1' });
    clearShopSessionCookie(res);
    return res;
  }
  const res = NextResponse.json({ ok: true, data: { deleted: true } });
  clearShopSessionCookie(res);
  return res;
});
