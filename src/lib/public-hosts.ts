// Repent Enterprise — configured public hosts (Task 87: the domain goes live).
// Developed and Powered by KINGTECH PLC.
//
// One tiny, PURE module (no Next, no Node APIs — importable from the Edge
// middleware and server code alike) that owns everything about the three
// hostname-separated experiences' configured domains:
//
//   SITE_HOST  (e.g. repententerprise.com)  — the public marketing website
//   SHOP_HOST  (e.g. shop.repententerprise.com) — the online storefront
//   POS_HOST   (e.g. pos.repententerprise.com) — the staff/admin entrance
//
// The business secured its domain (owner-confirmed, Task 87). The rules this
// module encodes, learned from how Vercel + registrars actually behave:
//
//   1. MULTI-HOST: every env accepts a comma-separated list
//      (SITE_HOST="repententerprise.com, www.repententerprise.com") for owners
//      who want to spell every served host out. The FIRST entry is the
//      CANONICAL host — the one canonical URLs, sitemap, OG cards, RSS and
//      unsubscribe links are built from.
//   2. WWW TOLERANCE: even when only the bare host is configured, a request
//      for its www variant (and vice versa) matches the same experience.
//      Vercel normally 301-redirects www ↔ apex to the primary domain, but a
//      missing redirect must NEVER leak the POS/admin login onto a public
//      www address — the middleware therefore treats www.repententerprise.com
//      as the same host as repententerprise.com, always.
//   3. HONEST DEFAULTS: unset env = empty list = no matching, exactly the
//      pre-domain behaviour (path-based /site and /shop routing).

/** "www.foo.com" → "foo.com"; anything else unchanged. */
export function stripWww(host: string): string {
  return host.startsWith('www.') ? host.slice(4) : host;
}

/** Normalizes a raw request host header value: first comma piece, trimmed,
 *  lowercased, ":port" suffix stripped ("repententerprise.com:3100" →
 *  "repententerprise.com"). Vercel's x-forwarded-host never carries a port,
 *  but a fronting proxy or a direct test hit might — the routing decision
 *  must never depend on it. (Hosts here are domain names; IPv6 literals are
 *  out of scope for this app's public hosts.) */
export function normalizeRequestHost(raw: string): string {
  const first = (raw ?? '').split(',')[0].trim().toLowerCase();
  const colon = first.indexOf(':');
  return colon === -1 ? first : first.slice(0, colon);
}

/** A configured host env value → normalized host list (lowercase, trimmed,
 *  empty entries dropped, duplicates removed). "a.com , www.a.com" →
 *  ["a.com", "www.a.com"]; "" / unset → []. */
export function configuredHostList(raw: string | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of (raw ?? '').split(',')) {
    const h = piece.trim().toLowerCase();
    if (!h || seen.has(h)) continue;
    seen.add(h);
    out.push(h);
  }
  return out;
}

/** The CANONICAL host of a configured env value — the first entry — or null
 *  when unset. Every URL the world sees (canonical, sitemap, OG, RSS,
 *  unsubscribe links) is built from THIS, never from the request host, so a
 *  stray alias can never mint non-canonical absolute URLs. */
export function canonicalHost(raw: string | undefined): string | null {
  return configuredHostList(raw)[0] ?? null;
}

/** Does an incoming request host belong to this configured experience?
 *  True for an exact entry, its www variant, or the bare form of a www
 *  entry (both directions — see rule 2 above). The request host is
 *  normalized first (comma lists, case, ":port"). */
export function hostMatchesConfigured(configured: string[], requestHost: string): boolean {
  if (configured.length === 0) return false;
  const req = normalizeRequestHost(requestHost);
  if (!req) return false;
  const reqBare = stripWww(req);
  return configured.some((c) => {
    const conf = c.trim().toLowerCase();
    if (!conf) return false;
    return conf === req || stripWww(conf) === reqBare;
  });
}
