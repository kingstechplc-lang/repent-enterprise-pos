// Repent Enterprise — public shop API form/redirect helpers (e-commerce Stage 3–4).
// Developed and Powered by KINGSTECH PLC.
//
// The public APIs speak TWO protocols with one code path:
//   - JSON (fetch islands, JS on): `{ ok, data }` envelopes and ApiError codes;
//   - urlencoded HTML forms (JS off): 303 PRG redirects — success lands on the
//     next page, failures bounce back with an honest ?err= banner. Set-Cookie
//     rides the redirect (it is a top-level navigation, so lax cookies apply).
// Host-aware paths: on the configured SHOP_HOST the /shop segment is stripped
// (clean URLs, the middleware rewrites documents back into /shop/*); everywhere
// else the /shop segment is kept.
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { shopHost } from '@/lib/ecommerce/catalog';

/** '/shop/account' → '/account' on the configured shop host, unchanged elsewhere. */
export function shopPath(req: NextRequest, path: string): string {
  const configured = shopHost();
  if (!configured) return path;
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '')
    .split(',')[0].trim().toLowerCase();
  return host === configured && path.startsWith('/shop/') ? path.slice(5) : path;
}

/** 303 PRG redirect to a shop path (host-aware) with optional query params. */
export function shopRedirect(
  req: NextRequest,
  path: string,
  params?: Record<string, string | undefined>
): NextResponse {
  const url = new URL(shopPath(req, path), req.nextUrl.origin);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, v);
    }
  }
  return NextResponse.redirect(url, 303);
}

/** True when this request carries an HTML form instead of JSON. */
export function isFormRequest(req: NextRequest): boolean {
  return !(req.headers.get('content-type') || '').includes('application/json');
}

/** Read the request body as a flat string map from either protocol. */
export async function readFormOrJson(
  req: NextRequest,
  jsonBody: Record<string, unknown> | undefined
): Promise<Record<string, string>> {
  if (isFormRequest(req)) {
    const form = await req.formData();
    const flat: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (typeof v === 'string') flat[k] = v;
    return flat;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(jsonBody ?? {})) {
    out[k] = v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v);
  }
  return out;
}

/** Checkbox truthiness across both protocols: true | '1' | 'on' | 'true'. */
export function formFlag(raw: string | boolean | undefined): boolean {
  if (raw === true) return true;
  if (typeof raw !== 'string') return false;
  return raw === '1' || raw === 'on' || raw === 'true';
}
