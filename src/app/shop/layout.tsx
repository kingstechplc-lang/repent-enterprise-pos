// Repent Enterprise — public online-shop layout (e-commerce Stage 1 skeleton).
// Developed and Powered by KINGTECH PLC.
//
// Owns the shop surface's chrome: sticky brand header + the fixed KINGTECH
// credit footer (sticky to the bottom of the viewport on short pages, pushed
// down naturally on long ones). The wrapper is the shop's own scroll
// container on desktop so the POS root layout's `lg:overflow-hidden` body
// rule cannot clip it; mobile keeps natural document scrolling.
//
// Manifest partition: /shop links its OWN manifest (shop-manifest.webmanifest,
// scope /shop) so installing the shop never installs the POS shell.
// SEO: the skeleton is noindex — Stage 2 (storefront + SEO) flips this and
// adds per-host canonical/OG/sitemap.
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Repent Enterprise — Online Shop',
  description:
    'Shop products from Repent Enterprise online. Developed and Powered by KINGTECH PLC.',
  applicationName: 'Repent Enterprise Online Shop',
  manifest: '/shop-manifest.webmanifest',
  robots: { index: false, follow: true },
};

export const viewport = {
  themeColor: '#0F1D3A',
  width: 'device-width',
  initialScale: 1,
};

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-[#0F1D3A] lg:h-dvh lg:overflow-y-auto">
      {children}
    </div>
  );
}
