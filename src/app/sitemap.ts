// Repent Enterprise — sitemap.xml (e-commerce Stage 2 SEO; Task 79 adds the marketing site home;
// Task 83 adds the CMS blog posts and custom pages).
// Developed and Powered by KINGTECH PLC.
//
// Honest policy (mirrors robots.ts and the /shop + /site layouts):
//   - The marketing website's home is listed once its real domain (SITE_HOST)
//     is configured — it markets the business, independent of the shop's
//     enablement. Shop URLs are listed only when the shop is enabled AND
//     SHOP_HOST is configured — URLs that only exist behind an SSO-gated
//     preview are never advertised.
//   - Task 83: the website's own content — /blog plus every PUBLISHED post
//     (/blog/{slug}) and every PUBLISHED custom page (/pages/{slug}) — joins
//     the site entries under SITE_HOST, independent of shop state. Content
//     reads are SAFE (empty on failure): the sitemap never 500s.
//   - Live shop: the home, every published slug-bearing category (/c/{slug})
//     and every published product PDP (/p/{slug}) with real last-modified
//     timestamps from the publish settings rows.
//   - Search pages are deliberately excluded (roboted out in robots.ts).
// Force-dynamic: reads live publish state on every request.
import type { MetadataRoute } from 'next';
import { getShopConfig, listSitemapEntries, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';
import { canonicalHost } from '@/lib/public-hosts';
import { listPublishedPosts, listPages } from '@/lib/site/content';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = shopHost();
  // Task 87: canonical (first) configured entry — a comma-separated
  // SITE_HOST list must never leak into a URL.
  const siteHost = canonicalHost(process.env.SITE_HOST);
  // Task 79 — the marketing website's home, independent of shop state.
  const siteEntries: MetadataRoute.Sitemap = siteHost
    ? [{ url: `https://${siteHost}/`, changeFrequency: 'weekly', priority: 1.0 }]
    : [];

  const org = await resolvePublicOrg().catch(() => null);

  // Task 83 — the website's own content: blog index + published posts +
  // published pages, listed only when the site's public domain exists.
  let siteContentEntries: MetadataRoute.Sitemap = [];
  if (siteHost && org) {
    const siteBase = `https://${siteHost}`;
    try {
      const posts = await listPublishedPosts(org.id, { perPage: 24 });
      const pages = await listPages(org.id);
      siteContentEntries = [
        { url: `${siteBase}/blog`, changeFrequency: 'daily' as const, priority: 0.9 },
        ...posts.items.map((p) => ({
          url: `${siteBase}/blog/${p.slug}`,
          lastModified: new Date(p.updatedAt),
          changeFrequency: 'weekly' as const,
          priority: 0.7,
        })),
        ...pages
          .filter((p) => p.status === 'PUBLISHED')
          .map((p) => ({
            url: `${siteBase}/pages/${p.slug}`,
            lastModified: new Date(p.updatedAt),
            changeFrequency: 'monthly' as const,
            priority: 0.6,
          })),
      ];
    } catch {
      // A failed content read must never take the sitemap down.
    }
  }

  if (!host || !org) return [...siteEntries, ...siteContentEntries];
  const enabled = await getShopConfig(org.id).then((c) => c.enabled).catch(() => false);
  if (!enabled) return [...siteEntries, ...siteContentEntries];

  const base = `https://${host}`;
  const { products, categories, bundles } = await listSitemapEntries(org.id);

  return [
    ...siteEntries,
    ...siteContentEntries,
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
}
