// Repent Enterprise — sitemap.xml (e-commerce Stage 2 SEO).
// Developed and Powered by KINGSTECH PLC.
//
// Honest policy (mirrors robots.ts and the /shop layout):
//   - Empty sitemap until the shop is enabled AND SHOP_HOST is configured —
//     URLs that only exist behind an SSO-gated preview are not advertised.
//   - Live: the shop home, every published slug-bearing category (/c/{slug})
//     and every published product PDP (/p/{slug}) with real last-modified
//     timestamps from the publish settings rows.
//   - Search pages are deliberately excluded (roboted out in robots.ts).
// Force-dynamic: reads live publish state on every request.
import type { MetadataRoute } from 'next';
import { getShopConfig, listSitemapEntries, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = shopHost();
  const org = await resolvePublicOrg();
  if (!host || !org) return [];
  const enabled = (await getShopConfig(org.id)).enabled;
  if (!enabled) return [];

  const base = `https://${host}`;
  const { products, categories, bundles } = await listSitemapEntries(org.id);

  const entries: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: 'daily', priority: 1.0 },
    ...categories.map((c) => ({
      url: `${base}/c/${c.slug}`,
      lastModified: c.updatedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    })),
    ...products.map((p) => ({
      url: `${base}/p/${p.slug}`,
      lastModified: p.updatedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
    // Task 56 — published storefront bundles get their own indexable pages.
    ...(bundles ?? []).map((b) => ({
      url: `${base}/b/${b.slug}`,
      lastModified: b.updatedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ];
  return entries;
}
