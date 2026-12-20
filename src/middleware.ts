// Repent Enterprise — hostname routing middleware (e-commerce Stage 1).
// Developed and Powered by KINGSTECH PLC.
//
// One application, one deployment, hostname-separated experiences
// (docs/ECOMMERCE-STAGE0-AUDIT.md §8–§9, docs/ECOMMERCE-STAGE1-FOUNDATION.md):
//   - Known SHOP host (env SHOP_HOST, e.g. shop.repententerprise.com):
//     document navigations are rewritten into the /shop segment (real routes,
//     SEO). APIs, build assets and static files always pass through
//     untouched. /shop/* paths pass through as-is.
//   - Known POS host (env POS_HOST) or ANY other host — including every
//     *.vercel.app preview and localhost — passes through UNCHANGED:
//     the POS experience at / behaves byte-for-byte exactly as before.
//   - When SHOP_HOST is unset (today: no domain purchased yet), the middleware
//     is a strict no-op for every request. The storefront remains reachable
//     directly at /shop/… (path-based dev routing — no domain required).
//
// Note (documented): on Vercel, changing SHOP_HOST requires a redeploy for the
// middleware to pick it up. The middleware never touches /api/*, /_next/*,
// static files, the service worker or manifests, so POS + public API traffic
// is structurally unaffected by this layer.

import { NextResponse, type NextRequest } from 'next/server';

/** True when the request path must never be rewritten (assets, APIs, files). */
function isPassthroughPath(pathname: string): boolean {
  return (
    pathname.startsWith('/shop') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/brand') ||
    pathname.startsWith('/icons') ||
    /^\/(?:favicon\.ico|logo\.svg|manifest\.webmanifest|shop-manifest\.webmanifest|sw\.js|robots\.txt|apple-touch-icon\.png|sitemap\.xml)$/.test(pathname) ||
    // Defensive: any path that looks like a file (has an extension) passes through.
    /\/[^/]+\.[a-zA-Z0-9]+$/.test(pathname)
  );
}

function requestHost(req: NextRequest): string {
  // Vercel sets x-forwarded-host for custom domains; fall back to Host.
  const fwd = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  return fwd.split(',')[0].trim().toLowerCase();
}

export function middleware(req: NextRequest) {
  const shopHost = (process.env.SHOP_HOST || '').trim().toLowerCase();
  // No-op without configuration — preserves today's behaviour exactly.
  if (!shopHost) return NextResponse.next();

  const host = requestHost(req);
  // Unknown hosts and the POS host always get the POS experience at /.
  if (host !== shopHost) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (isPassthroughPath(pathname)) return NextResponse.next();

  // Shop host + document path → serve from the /shop segment.
  const url = req.nextUrl.clone();
  url.pathname = pathname === '/' ? '/shop' : `/shop${pathname.endsWith('/') ? pathname.slice(0, -1) : pathname}`;
  return NextResponse.rewrite(url);
}

export const config = {
  // Skip Next internals, APIs and known static roots entirely — the middleware
  // then only sees document-style requests (and unknown root files, which the
  // passthrough guard inside handles).
  matcher: ['/((?!api|_next/static|_next/image|brand|icons).*)'],
};
