// Repent Enterprise — public marketing-site layout (Task 79).
// Developed and Powered by KINGSTECH PLC.
//
// Owns the site's SEO contract, mirroring the storefront's honest policy
// (src/app/shop/layout.tsx): indexable ONLY when the owner has configured a
// real public domain (SITE_HOST) — a marketing page reachable solely through
// a preview URL must never be advertised to crawlers. Canonical URLs and the
// OpenGraph base follow the same host. The wrapper keeps the sticky-footer
// chrome contract: footer pinned to the viewport bottom on short pages,
// pushed naturally on long ones.
import type { Metadata } from 'next';
import { siteHost } from './_lib';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  const host = siteHost();
  const base = host ? `https://${host}` : undefined;

  return {
    title: 'Repent Enterprise — Baby Products, Mother Care & General Merchandise in Ghana',
    description:
      'Repent Enterprise is your trusted Ghanaian shop for baby diapers, infant formula, feeding essentials, baby skincare, toys, maternity care and quality household goods. Shop online with nationwide delivery, pay with Mobile Money, card or cash on delivery, or visit our store.',
    keywords: [
      'baby products Ghana',
      'baby shop online Ghana',
      'diapers Ghana',
      'infant formula Ghana',
      'baby skincare Accra',
      'mother care products',
      'maternity products Ghana',
      'household goods Ghana',
      'general merchandise Ghana',
      'online baby store Ghana',
      'Repent Enterprise',
    ],
    applicationName: 'Repent Enterprise',
    ...(base ? { metadataBase: new URL(base) } : {}),
    alternates: { canonical: base ? '/' : undefined },
    robots: host
      ? { index: true, follow: true, googleBot: { index: true, follow: true } }
      : { index: false, follow: false },
    openGraph: {
      type: 'website',
      siteName: 'Repent Enterprise',
      title: 'Repent Enterprise — Baby Products, Mother Care & General Merchandise in Ghana',
      description:
        'Trusted baby essentials, mother care and quality household goods for Ghanaian families. Shop online with nationwide delivery — Mobile Money, card or cash on delivery.',
      url: base ? '/' : undefined,
      images: [{ url: '/site/og-cover.png', width: 1344, height: 768, alt: 'Repent Enterprise — baby products and general merchandise shop in Ghana' }],
    },
    twitter: {
      card: 'summary_large_image',
      title: 'Repent Enterprise — Baby Products & General Merchandise in Ghana',
      description: 'Shop trusted baby essentials, mother care and household goods online with nationwide delivery across Ghana.',
      images: ['/site/og-cover.png'],
    },
  };
}

export const viewport = {
  themeColor: '#08122A',
  width: 'device-width',
  initialScale: 1,
};

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh flex-col bg-white text-navy-900">{children}</div>;
}
