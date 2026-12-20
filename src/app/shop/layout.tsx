// Repent Enterprise — public online-shop layout (e-commerce Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
// Owns the shop surface's chrome contract: sticky brand header + the fixed
// KINGSTECH credit footer (sticky to the bottom of the viewport on short
// pages, pushed down naturally on long ones). The wrapper is the shop's own
// scroll container on desktop so the POS root layout's `lg:overflow-hidden`
// body rule cannot clip it; mobile keeps natural document scrolling.
//
// Manifest partition: /shop links its OWN manifest (shop-manifest.webmanifest,
// scope /shop) so installing the shop never installs the POS shell.
//
// SEO (Stage 2): metadata is now generated per-request from LIVE state —
//   robots index=true ONLY when the shop is enabled AND a real public domain
//   (SHOP_HOST) is configured; otherwise the honest pre-launch noindex. The
//   same policy drives /robots.txt and /sitemap.xml (src/app/robots.ts,
//   src/app/sitemap.ts) — the three must always agree.
import type { Metadata } from 'next';
import { getShopConfig, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const org = await resolvePublicOrg();
  const enabled = org ? (await getShopConfig(org.id)).enabled : false;
  const host = shopHost();
  const indexable = enabled && !!host;
  const orgName = org?.name ?? 'Repent Enterprise';

  return {
    title: {
      default: `${orgName} — Online Shop`,
      template: `%s · ${orgName} Online Shop`,
    },
    description: org
      ? `Shop products online from ${org.name}${org.address ? ` (${org.address})` : ''}. Browse our catalogue${org.phone ? ` and order by phone on ${org.phone}` : ' online'}.`
      : 'Shop products from Repent Enterprise online. Developed and Powered by KINGSTECH PLC.',
    applicationName: `${orgName} Online Shop`,
    manifest: '/shop-manifest.webmanifest',
    robots: { index: indexable, follow: true },
    ...(host ? { metadataBase: new URL(`https://${host}`) } : {}),
  };
}

export const viewport = {
  themeColor: '#0F1D3A',
  width: 'device-width',
  initialScale: 1,
};

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-shop-scroll
      className="flex min-h-dvh flex-col bg-white text-[#0F1D3A] lg:h-dvh lg:overflow-y-auto"
    >
      {children}
    </div>
  );
}
