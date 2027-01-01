// Repent Enterprise — public marketing-site layout (Task 79; Task 85 copy).
// Developed and Powered by KINGTECH PLC.
//
// Owns the site's SEO contract, mirroring the storefront's honest policy
// (src/app/shop/layout.tsx): indexable ONLY when the owner has configured a
// real public domain (SITE_HOST) — a marketing page reachable solely through
// a preview URL must never be advertised to crawlers. Canonical URLs and the
// OpenGraph base follow the same host. The wrapper keeps the sticky-footer
// chrome contract: footer pinned to the viewport bottom on short pages,
// pushed naturally on long ones.
//
// Task 85: the metadata markets the GENERAL retailer (provisions, books &
// stationery, babycare, household goods — not one department), and the
// OpenGraph / Twitter card honours the owner's uploaded share image
// (Website & Content → Assets) with a safe designed default.
import type { Metadata } from 'next';
import { siteHost, getSiteOgImage } from './_lib';

export const dynamic = 'force-dynamic';

const TITLE = 'Repent Enterprise — Provisions, Books & Stationery, Babycare & Household Goods in Ghana';
const DESCRIPTION =
  'Repent Enterprise is your trusted Ghanaian shop for provisions and groceries, books and stationery, mother & babycare, maternity care and quality household goods. Shop online with nationwide delivery, pay with Mobile Money, card or cash on delivery, or visit our store.';

export async function generateMetadata(): Promise<Metadata> {
  const host = siteHost();
  const base = host ? `https://${host}` : undefined;
  // Safe read: an unreachable database answers the designed default card.
  const og = await getSiteOgImage();
  const ogUrl = og.src.startsWith('/') ? `${base ?? ''}${og.src}` : og.src;

  return {
    title: TITLE,
    description: DESCRIPTION,
    keywords: [
      'provisions shop Ghana',
      'groceries online Ghana',
      'books and stationery Ghana',
      'school books Ghana',
      'baby products Ghana',
      'maternity products Ghana',
      'household goods Ghana',
      'general merchandise Ghana',
      'online shop Ghana',
      'wholesale Ghana',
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
      title: TITLE,
      description:
        'Provisions, books & stationery, babycare and household goods for Ghanaian homes, schools and businesses. Shop online with nationwide delivery — Mobile Money, card or cash on delivery.',
      url: base ? '/' : undefined,
      images: [{ url: ogUrl, width: 1344, height: 768, alt: og.alt }],
    },
    twitter: {
      card: 'summary_large_image',
      title: 'Repent Enterprise — General Merchandise & Family Retail in Ghana',
      description: 'Shop provisions, books & stationery, babycare and household goods online with nationwide delivery across Ghana.',
      images: [ogUrl],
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
