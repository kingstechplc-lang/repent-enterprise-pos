// Repent Enterprise — public website RSS feed (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// GET /site/blog/feed → RSS 2.0 of every PUBLISHED post (30 newest). Served
// at a DOTLESS path on purpose: the hostname middleware passes file-like
// paths (…xml) through untouched, which would 404 on the site host — a feed
// at /blog/feed is the honest, host-safe route. Content-type is
// application/rss+xml, so every reader subscribes cleanly.
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { listPublishedPosts } from '@/lib/site/content';
import { siteHost } from '../../_lib';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Excerpt-style plain text of a markdown body (first ~280 chars, no tags). */
function plainIntro(body: string, excerpt: string): string {
  const source = excerpt || body;
  const text = source.replace(/[#*_`>\[\]()!|~-]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 280 ? `${text.slice(0, 277)}…` : text;
}

export async function GET(req: Request) {
  const org = await resolvePublicOrg().catch(() => null);
  const host = siteHost();
  // Absolute URLs wherever honestly possible: the configured public domain
  // first, else the request's own origin (previews still produce a feed every
  // reader can resolve).
  const origin = host
    ? `https://${host}`
    : new URL(req.url).origin;

  // Safe read: no org / DB down → an honest empty feed, never a 500 — a feed
  // file must render like robots.txt renders.
  const posts = org ? (await listPublishedPosts(org.id, { perPage: 24 })).items : [];
  const name = org?.name ?? 'Repent Enterprise';
  // Clean /blog URLs when the public domain is configured (the middleware
  // rewrites them); path-based /site/blog everywhere else.
  const blogPath = host ? '/blog' : '/site/blog';

  const itemsXml = posts
    .map((p) => {
      const url = `${origin}${blogPath}/${p.slug}`;
      return `    <item>
      <title>${esc(p.title)}</title>
      <link>${esc(url)}</link>
      <guid isPermaLink="true">${esc(url)}</guid>
      <description>${esc(plainIntro(p.body, p.excerpt))}</description>
      ${p.authorName ? `<author>${esc(p.authorName)}</author>` : ''}
      ${p.tags.length > 0 ? `<category>${esc(p.tags[0])}</category>` : ''}
      <pubDate>${new Date(p.publishedAt ?? p.createdAt).toUTCString()}</pubDate>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(`${name} — Blog, News & Guides`)}</title>
    <link>${esc(`${origin}${blogPath}`)}</link>
    <description>Latest articles, guides and shop news from ${esc(name)} — provisions, books &amp; stationery, babycare and household goods for Ghanaian homes, schools and businesses.</description>
    <language>en-gh</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${esc(`${origin}${blogPath}/feed`)}" rel="self" type="application/rss+xml" />
${itemsXml}
  </channel>
</rss>
`;

  return new Response(xml, {
    status: 200,
    headers: {
      'content-type': 'application/rss+xml; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=600, stale-while-revalidate=3600',
    },
  });
}
