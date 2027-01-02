// Repent Enterprise — robots.txt (e-commerce Stage 2 SEO; Task 79 adds the marketing site host).
// Developed and Powered by KINGSTECH PLC.
//
// HONEST policy, mirrored by the /shop and /site layout metadata (the three
// must agree):
//   - Search indexing is allowed ONLY when at least one public surface has a
//     real public domain configured (SITE_HOST — the marketing website, or
//     SHOP_HOST — the storefront). A surface reachable only through an
//     SSO-gated preview URL must never be advertised to crawlers.
//   - /api/* is always disallowed — the public catalog API is for customer
//     browsers, not crawlers.
//   - Everything else (the POS at /) sits behind authentication; per-page meta
//     robots keep the POS noindex even when public hosts are live.
// Force-dynamic: this file reads live shop state + env on every request.
import type { MetadataRoute } from 'next';
import { getShopConfig, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';
import { canonicalHost } from '@/lib/public-hosts';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = shopHost();
  // Task 87: canonical (first) configured entry — a comma-separated
  // SITE_HOST list must never leak into a URL.
  const siteHost = canonicalHost(process.env.SITE_HOST);
  // A robots.txt must NEVER 500 (a failed file = crawlers assume no rules).
  // On any database hiccup we answer the honest pre-launch policy instead.
  let shopEnabled = false;
  try {
    const org = await resolvePublicOrg();
    shopEnabled = org ? (await getShopConfig(org.id)).enabled : false;
  } catch { /* unreachable database → not live → pre-launch policy */ }

  const hasPublicDomain = !!siteHost || (!!host && shopEnabled);
  if (!hasPublicDomain) {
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
        // account + auth pages, both the path-based and the clean-domain forms)
        // never belong in an index; search pages stay out as before.
        disallow: [
          '/api/',
          '/site/search',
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
    sitemap: `https://${siteHost ?? host}/sitemap.xml`,
  };
}
