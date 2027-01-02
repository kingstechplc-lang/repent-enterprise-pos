// Repent Enterprise — the public base URL for links we put in outbound
// messages (Task 87; extracted from unsubscribe.ts + arkesel.ts, which had
// grown two copies of the same resolution).
// Developed and Powered by KINGTECH PLC.
//
// Priority (changed in Task 87, deliberately):
//   1. COMMS_PUBLIC_URL — the explicit override, for unusual installs.
//   2. SITE_HOST        — the business's real public domain. Once the secured
//      domain (e.g. repententerprise.com) is connected, every unsubscribe
//      link and SMS callback carries the branded, deployment-independent
//      address: https://repententerprise.com/api/… — stable across redeploys
//      and trustworthy in a customer's inbox (the /api routes are served on
//      every host of this deployment, so this is always reachable).
//   3. VERCEL_URL       — the per-deployment *.vercel.app address (the honest
//      pre-domain fallback; it works, but it changes per deployment).
import { canonicalHost } from '@/lib/public-hosts';

function normalizeExplicit(raw: string): string {
  const v = raw.trim().replace(/\/+$/, '');
  return v.startsWith('http') ? v : `https://${v}`;
}

/** Public base of THIS deployment for outbound-message links, or null when
 *  nothing public can be named (local dev) — callers then honestly omit the
 *  link rather than guess. */
export function commsPublicBaseUrl(): string | null {
  const explicit = process.env.COMMS_PUBLIC_URL?.trim();
  if (explicit) return normalizeExplicit(explicit);
  const site = canonicalHost(process.env.SITE_HOST);
  if (site) return `https://${site}`;
  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel}`;
  return null;
}
