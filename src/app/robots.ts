// Repent Enterprise — robots.txt (e-commerce Stage 2 SEO).
// Developed and Powered by KINGSTECH PLC.
//
// HONEST policy, mirrored by the /shop layout metadata (the two must agree):
//   - Search indexing is allowed ONLY when the shop is enabled AND a real
//     public domain is configured (SHOP_HOST). A shop reachable only through
//     an SSO-gated preview URL must never be advertised to crawlers.
//   - /api/* is always disallowed — the public catalog API is for customer
//     browsers, not crawlers.
//   - Everything else (the POS at /) sits behind authentication; when the
//     shop IS live, the only host crawlers should ever see is the shop host,
//     where "/" IS the shop (middleware rewrites it).
// Force-dynamic: this file reads live shop state + env on every request.
import type { MetadataRoute } from 'next';
import { getShopConfig, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = shopHost();
  const org = await resolvePublicOrg();
  const enabled = org ? (await getShopConfig(org.id)).enabled : false;

  if (!host || !enabled) {
    // Pre-launch / pre-domain: nothing about this deployment is public.
    return {
      rules: [{ userAgent: '*', disallow: '/' }],
    };
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // Personal / transitory pages (Stage 3 cart+checkout+thanks, Stage 4
        // account + auth pages, both the path-based and the future shop-domain
        // clean forms) never belong in an index; search pages stay out as before.
        disallow: [
          '/api/',
          '/shop/search',
          '/shop/cart',
          '/shop/checkout',
          '/shop/thanks',
          '/shop/login',
          '/shop/register',
          '/shop/recover',
          '/shop/reset',
          '/shop/account',
          '/shop/notifications', // Task 60 — the customer's private bell
          '/cart',
          '/checkout',
          '/thanks',
          '/login',
          '/register',
          '/recover',
          '/reset',
          '/account',
          '/notifications',
        ],
      },
    ],
    sitemap: `https://${host}/sitemap.xml`,
  };
}
