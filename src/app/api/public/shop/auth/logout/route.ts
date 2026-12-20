// Repent Enterprise — PUBLIC customer logout API (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Revokes the storefront session server-side (row marked revokedAt) and clears
// the cookie. Works from a plain form (303 PRG to the shop home) or JSON.
import { NextRequest, NextResponse } from 'next/server';
import { route } from '@/lib/api';
import { isFormRequest, shopRedirect } from '@/lib/ecommerce/public-form';
import { clearShopSessionCookie, revokeShopSession } from '@/lib/ecommerce/customers';

export const POST = route({ public: true }, async (ctx) => {
  const req = ctx.req as NextRequest;
  await revokeShopSession(req); // no-op when no session — logout is always safe
  if (isFormRequest(req)) {
    const res = shopRedirect(req, '/shop/');
    clearShopSessionCookie(res);
    return res;
  }
  const res = NextResponse.json({ ok: true, data: { loggedOut: true } });
  clearShopSessionCookie(res as NextResponse);
  return res;
});
