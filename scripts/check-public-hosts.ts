// Repent Enterprise — Task 87 VERIFICATION HARNESS (public hosts / domain wiring).
// Developed and Powered by KINGTECH PLC.
//
// Run: bun scripts/check-public-hosts.ts
//
// Exercises the PURE host layer every hostname-dependent feature now rides on
// (src/lib/public-hosts.ts + src/lib/comms/public-url.ts):
//   T1  configuredHostList — parsing, trimming, case, dedupe, empty
//   T2  canonicalHost — first entry wins; null when unset
//   T3  hostMatchesConfigured — exact, www-tolerance (both directions),
//       comma lists, cross-experience isolation, unknown hosts
//   T4  commsPublicBaseUrl — COMMS_PUBLIC_URL → SITE_HOST → VERCEL_URL
//       priority (Task 87: the secured domain now beats the per-deployment
//       vercel.app address), normalization of scheme/slash accidents
//   T5  the middleware's routing-decision table, replayed through the SAME
//       helpers the middleware uses: which experience serves for a given
//       (SHOP_HOST, SITE_HOST, request host) — incl. the www-leak guard
//       (www of a configured site host must NEVER fall through to the POS)
import { configuredHostList, canonicalHost, hostMatchesConfigured, normalizeRequestHost, stripWww } from '../src/lib/public-hosts';
import { commsPublicBaseUrl } from '../src/lib/comms/public-url';

const PASS: string[] = [];
const FAIL: string[] = [];
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { PASS.push(name); console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`); }
  else { FAIL.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

function setEnv(vars: Record<string, string | undefined>) {
  for (const k of ['COMMS_PUBLIC_URL', 'SITE_HOST', 'SHOP_HOST', 'VERCEL_URL', 'POS_HOST', 'VERCEL_PROJECT_PRODUCTION_URL']) delete process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v !== undefined) process.env[k] = v;
  }
}

async function main() {
  console.log('T1 — configuredHostList parsing');
  check('unset → empty list', configuredHostList(undefined).length === 0);
  check('empty / whitespace-only → empty list', configuredHostList('  ').length === 0);
  const l = configuredHostList(' RepentEnterprise.COM , www.RepentEnterprise.com ,, repententerprise.com ');
  check('comma list parsed, trimmed, lowercased', l.length === 2 && l[0] === 'repententerprise.com' && l[1] === 'www.repententerprise.com', l.join(' | '));
  check('duplicates dropped', configuredHostList('a.com, a.com, A.COM').length === 1);

  console.log('T2 — canonicalHost (the URL-building host)');
  check('unset → null', canonicalHost(undefined) === null);
  check('single → itself', canonicalHost('shop.repententerprise.com') === 'shop.repententerprise.com');
  check('comma list → FIRST entry', canonicalHost('repententerprise.com, www.repententerprise.com') === 'repententerprise.com');

  console.log('T3 — hostMatchesConfigured (the routing decision)');
  const site = configuredHostList('repententerprise.com');
  check('exact match', hostMatchesConfigured(site, 'repententerprise.com'));
  check('www variant of a configured bare host matches (the leak guard)', hostMatchesConfigured(site, 'www.repententerprise.com'));
  check('bare request matches a configured www entry (reverse tolerance)', hostMatchesConfigured(configuredHostList('www.repententerprise.com'), 'repententerprise.com'));
  check('case-insensitive request host', hostMatchesConfigured(site, 'REPENTENTERPRISE.COM'));
  check('unknown host does NOT match', !hostMatchesConfigured(site, 'repent-enterprise-pos.vercel.app'));
  check('shop subdomain is NOT the site host', !hostMatchesConfigured(site, 'shop.repententerprise.com'));
  check('different list never cross-matches', !hostMatchesConfigured(configuredHostList('shop.repententerprise.com'), 'repententerprise.com'));
  check('empty list matches nothing', !hostMatchesConfigured([], 'repententerprise.com'));
  check('explicit list entry matches', hostMatchesConfigured(configuredHostList('a.com, b.com'), 'b.com'));
  check('www of the SECOND list entry also matches', hostMatchesConfigured(configuredHostList('a.com, b.com'), 'www.b.com'));
  check('stripWww only strips a leading www', stripWww('www.x.com') === 'x.com' && stripWww('shop.x.com') === 'shop.x.com' && stripWww('wwwwww.com') === 'wwwwww.com');
  check('host with :port still matches (port stripped)', hostMatchesConfigured(site, 'repententerprise.com:3100'));
  check('normalizeRequestHost: comma list + case + port', normalizeRequestHost('RepentEnterprise.COM:3100, other.com') === 'repententerprise.com');
  check('normalizeRequestHost: empty → empty', normalizeRequestHost('') === '');
  // a www-of-www edge: www.www.x.com → www.x.com (bare) — must not match a
  // configured 'www.x.com'? stripWww('www.www.x.com')='www.x.com' and
  // configured www.x.com's bare form is x.com — so no match. Correct: only
  // ONE www layer is tolerated.
  check('only ONE www layer is tolerated', !hostMatchesConfigured(configuredHostList('www.x.com'), 'www.www.x.com'));

  console.log('T4 — commsPublicBaseUrl priority (unsubscribe links + SMS callbacks)');
  setEnv({});
  check('nothing set → null (local dev: no link is invented)', commsPublicBaseUrl() === null);
  setEnv({ VERCEL_URL: 'repent-enterprise-pos-abc.vercel.app' });
  check('pre-domain fallback: VERCEL_URL', commsPublicBaseUrl() === 'https://repent-enterprise-pos-abc.vercel.app');
  setEnv({ VERCEL_URL: 'repent-enterprise-pos-abc.vercel.app', SITE_HOST: 'repententerprise.com' });
  check('Task 87 priority: the secured domain beats VERCEL_URL', commsPublicBaseUrl() === 'https://repententerprise.com');
  setEnv({ SITE_HOST: 'repententerprise.com, www.repententerprise.com' });
  check('comma list → canonical (first) entry in links', commsPublicBaseUrl() === 'https://repententerprise.com');
  setEnv({ SITE_HOST: 'repententerprise.com', COMMS_PUBLIC_URL: 'https://custom.example.com/' });
  check('explicit COMMS_PUBLIC_URL wins', commsPublicBaseUrl() === 'https://custom.example.com');
  setEnv({ COMMS_PUBLIC_URL: 'custom.example.com///' });
  check('scheme-less explicit value normalized + slashes stripped', commsPublicBaseUrl() === 'https://custom.example.com');

  console.log('T5 — middleware routing-decision table (same helpers, same precedence)');
  // Mirrors middleware.ts exactly: shop hosts first, then site hosts, else POS.
  const decide = (shopRaw: string | undefined, siteRaw: string | undefined, req: string): 'shop' | 'site' | 'pos' => {
    const shopHosts = configuredHostList(shopRaw);
    const siteHosts = configuredHostList(siteRaw);
    if (shopHosts.length === 0 && siteHosts.length === 0) return 'pos'; // strict no-op pre-domain
    const isShop = hostMatchesConfigured(shopHosts, req);
    const isSite = hostMatchesConfigured(siteHosts, req);
    if (!isShop && !isSite) return 'pos';
    return isShop ? 'shop' : 'site';
  };
  check('pre-domain (no env): every host → POS/path-based', decide(undefined, undefined, 'repententerprise.com') === 'pos');
  check('site host → website', decide('shop.repententerprise.com', 'repententerprise.com', 'repententerprise.com') === 'site');
  check('www of the site host → website (never the POS)', decide('shop.repententerprise.com', 'repententerprise.com', 'www.repententerprise.com') === 'site');
  check('shop host → storefront', decide('shop.repententerprise.com', 'repententerprise.com', 'shop.repententerprise.com') === 'shop');
  check('vercel.app preview → POS', decide('shop.repententerprise.com', 'repententerprise.com', 'repent-enterprise-pos.vercel.app') === 'pos');
  check('localhost → POS', decide('shop.repententerprise.com', 'repententerprise.com', 'localhost:3000') === 'pos');
  check('misconfigured same host in both lists → shop wins (revenue-critical)', decide('repententerprise.com', 'repententerprise.com', 'repententerprise.com') === 'shop');
  check('only SITE_HOST set: unknown host still → POS', decide(undefined, 'repententerprise.com', 'other.example.com') === 'pos');
  check('www of shop host → storefront', decide('shop.repententerprise.com', 'repententerprise.com', 'www.shop.repententerprise.com') === 'shop');

  console.log(`\n${PASS.length} passed, ${FAIL.length} failed`);
  if (FAIL.length > 0) { console.error('FAILURES:\n' + FAIL.join('\n')); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
