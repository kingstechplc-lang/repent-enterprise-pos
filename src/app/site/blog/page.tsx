// Repent Enterprise — public website: BLOG INDEX (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The owner's published posts, guides and announcements (Website & Content →
// Posts): search + tag filters run SERVER-side (crawlable links, no client
// fetch waterfall), pagination is honest, and the empty state says the truth —
// "nothing published yet" — instead of a fake demo feed. Safe reads: an
// unreachable database renders the same empty state, never a 500.
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Newspaper, Search, Tag } from 'lucide-react';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { listPublishedPosts, listPostTags } from '@/lib/site/content';
import { getSiteData, sitePrefix, shopHref, staffSignInHref } from '../_lib';
import { SiteHeader } from '../_components/site-header';
import { SiteFooter } from '../_components/site-footer';
import { PostCard } from '../_components/post-card';
import { NewsletterForm } from '../_components/newsletter-form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const org = await resolvePublicOrg().catch(() => null);
  const name = org?.name ?? 'Repent Enterprise';
  return {
    title: `Blog, News & Guides — ${name}`,
    description: `Baby-care advice, shopping guides, new arrivals and shop news from the ${name} team — for Ghanaian families.`,
  };
}

function firstParam(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

export default async function BlogIndexPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const data = await getSiteData();
  const prefix = await sitePrefix();
  const org = data.live ? await resolvePublicOrg().catch(() => null) : null;

  const q = firstParam(sp.q).trim().slice(0, 80);
  const tag = firstParam(sp.tag).trim().slice(0, 40).toLowerCase();
  const page = Math.max(1, Math.floor(Number(firstParam(sp.page)) || 1) || 1);

  // Safe reads: no org / unreachable DB → empty listing (the honest empty
  // state below renders) — never an error page.
  const result = org
    ? await listPublishedPosts(org.id, { q, tag, page, perPage: 9 })
    : { items: [], total: 0, page: 1, totalPages: 1 };
  const tags = org ? await listPostTags(org.id) : [];

  // Query helpers keep filters while paging.
  const pageHref = (n: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (tag) params.set('tag', tag);
    params.set('page', String(n));
    return `${prefix}/blog?${params.toString()}`;
  };
  const tagHref = (t: string | null) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (t && t !== tag) params.set('tag', t);
    return `${prefix}/blog${params.toString() ? `?${params.toString()}` : ''}`;
  };

  const hasFilters = q !== '' || tag !== '';

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-gold-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-navy-950"
      >
        Skip to content
      </a>
      <SiteHeader
        orgName={data.orgName}
        phone={data.phone}
        staffHref={staffSignInHref()}
        shopHref={shopHref()}
        prefix={prefix}
        announcement={data.settings.announcement}
        extraNav={[
          { href: `${prefix}/blog`, label: 'Blog' },
          ...data.navPages.map((p) => ({ href: `${prefix}/pages/${p.slug}`, label: p.label })),
        ]}
      />
      <main id="main" className="flex-1">
        {/* ---------- Header band ---------- */}
        <section aria-labelledby="blog-heading" className="relative overflow-hidden bg-navy-950">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-gold-500/10 blur-3xl" />
            <div className="absolute -right-24 top-24 h-72 w-72 rounded-full bg-gold-400/10 blur-3xl" />
            <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold-500/40 to-transparent" />
          </div>
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <p className="inline-flex items-center gap-2 rounded-full border border-gold-400/30 bg-gold-500/10 px-3 py-1 text-xs font-semibold text-gold-300">
              <Newspaper className="h-3.5 w-3.5" aria-hidden="true" /> From the {data.orgName} team
            </p>
            <h1 id="blog-heading" className="mt-4 font-serif text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:text-5xl">
              Blog, news &amp; guides
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-navy-100 sm:text-lg">
              Baby-care know-how, shopping guides, new arrivals and shop news — written for Ghanaian
              families by the people who stock the shelves.
            </p>
            {/* Search — a real GET form: works without JS, crawlable, honest. */}
            <form action={`${prefix}/blog`} method="get" role="search" className="mt-7 flex max-w-xl items-center gap-2">
              <label htmlFor="blog-q" className="sr-only">Search posts</label>
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-300" aria-hidden="true" />
                <input
                  id="blog-q"
                  type="search"
                  name="q"
                  defaultValue={q}
                  maxLength={80}
                  placeholder="Search posts, guides and announcements…"
                  className="w-full rounded-xl border border-white/15 bg-white/10 py-3 pl-11 pr-4 text-sm text-white placeholder:text-navy-300 focus:border-gold-400/60 focus:outline-none focus:ring-2 focus:ring-gold-400/30"
                />
              </div>
              {tag && <input type="hidden" name="tag" value={tag} />}
              <button
                type="submit"
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 px-5 py-3 text-sm font-bold text-navy-950 shadow-md shadow-gold-500/20 transition hover:from-gold-400 hover:to-gold-500"
              >
                Search
              </button>
            </form>
            {/* Tag chips — server links, the active one gold. */}
            {tags.length > 0 && (
              <ul className="mt-5 flex flex-wrap items-center gap-2" aria-label="Filter by tag">
                <li className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-navy-300">
                  <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Tags
                </li>
                {tag && (
                  <li>
                    <Link
                      href={tagHref(null)}
                      aria-current="true"
                      className="inline-flex items-center gap-1 rounded-full bg-gold-500 px-3 py-1 text-xs font-bold text-navy-950 shadow-sm transition hover:bg-gold-400"
                    >
                      #{tag} ✕
                    </Link>
                  </li>
                )}
                {tags
                  .filter((t) => t !== tag)
                  .map((t) => (
                    <li key={t}>
                      <Link
                        href={tagHref(t)}
                        className="inline-block rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-navy-100 transition hover:border-gold-400/50 hover:text-gold-300"
                      >
                        #{t}
                      </Link>
                    </li>
                  ))}
              </ul>
            )}
            <p className="mt-6 text-xs text-navy-300">
              Prefer feed readers? <a href={`${prefix}/blog/feed`} className="font-semibold text-gold-300 underline decoration-gold-400/50 underline-offset-2 transition hover:text-gold-200">Subscribe to our RSS feed</a>.
            </p>
          </div>
        </section>

        {/* ---------- Listing ---------- */}
        <section aria-label="Posts" className="bg-white">
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
            {result.items.length > 0 ? (
              <>
                <p className="text-[13px] font-medium text-navy-500" aria-live="polite">
                  {hasFilters
                    ? `${result.total} result${result.total === 1 ? '' : 's'}${tag ? ` for #${tag}` : ''}${q ? ` matching “${q}”` : ''}`
                    : `${result.total} published post${result.total === 1 ? '' : 's'}`}
                </p>
                <ul className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {result.items.map((p, i) => (
                    <li key={p.slug} className="h-full">
                      <PostCard post={p} prefix={prefix} priority={i < 3} />
                    </li>
                  ))}
                </ul>
                {result.totalPages > 1 && (
                  <nav aria-label="Pagination" className="mt-12 flex items-center justify-center gap-2">
                    <Link
                      href={pageHref(Math.max(1, page - 1))}
                      aria-disabled={page <= 1}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${page <= 1 ? 'pointer-events-none border-navy-100 text-navy-300' : 'border-navy-200 text-navy-700 hover:border-gold-400 hover:text-gold-700'}`}
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Newer
                    </Link>
                    {Array.from({ length: result.totalPages }).map((_, idx) => {
                      const n = idx + 1;
                      const current = n === page;
                      return (
                        <Link
                          key={n}
                          href={pageHref(n)}
                          aria-current={current ? 'page' : undefined}
                          className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border text-sm font-bold transition ${current ? 'border-gold-500 bg-gold-500 text-navy-950 shadow-sm' : 'border-navy-200 text-navy-700 hover:border-gold-400 hover:text-gold-700'}`}
                        >
                          {n}
                        </Link>
                      );
                    })}
                    <Link
                      href={pageHref(Math.min(result.totalPages, page + 1))}
                      aria-disabled={page >= result.totalPages}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${page >= result.totalPages ? 'pointer-events-none border-navy-100 text-navy-300' : 'border-navy-200 text-navy-700 hover:border-gold-400 hover:text-gold-700'}`}
                    >
                      Older <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </nav>
                )}
              </>
            ) : (
              /* Honest empty state: either nothing published yet or nothing
                 matched — never a fabricated demo feed. */
              <div className="mx-auto flex max-w-xl flex-col items-center rounded-2xl border border-dashed border-navy-200 bg-navy-50/40 px-6 py-16 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-navy-300 shadow-sm">
                  <Newspaper className="h-7 w-7" aria-hidden="true" />
                </span>
                <h2 className="mt-4 font-serif text-xl font-bold text-navy-900">
                  {hasFilters ? 'Nothing matched your search' : 'No posts published yet'}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-navy-500">
                  {hasFilters
                    ? 'Try a different word, or clear the filters to browse everything.'
                    : 'Our team is preparing helpful articles, guides and shop news — check back soon, or subscribe below and never miss the first one.'}
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  {hasFilters && (
                    <Link href={`${prefix}/blog`} className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-navy-800">
                      Clear filters
                    </Link>
                  )}
                  <Link href={`${prefix}/`} className="inline-flex items-center gap-2 rounded-xl border border-navy-200 px-5 py-2.5 text-sm font-bold text-navy-700 transition hover:border-gold-400 hover:text-gold-700">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to home
                  </Link>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ---------- Newsletter ---------- */}
        <section aria-labelledby="blognews-heading" className="bg-navy-950">
          <div className="mx-auto flex max-w-7xl flex-col items-center gap-5 px-4 py-11 text-center sm:px-6">
            <h2 id="blognews-heading" className="font-serif text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              Never miss a guide
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-navy-200">
              Get new articles and offers by email the moment they land.
            </p>
            <NewsletterForm source="blog" />
          </div>
        </section>
      </main>
      <SiteFooter
        orgName={data.orgName}
        tagline={data.tagline}
        address={data.address}
        phone={data.phone}
        phoneHref={data.phone ? `tel:${data.phone.replace(/\s+/g, '')}` : null}
        whatsappHref={
          data.whatsapp
            ? `https://wa.me/${data.whatsapp.replace(/[^\d]/g, '')}?text=${encodeURIComponent('Hello Repent Enterprise! I would like to make an enquiry.')}`
            : null
        }
        staffHref={staffSignInHref()}
        shopHref={shopHref()}
        prefix={prefix}
        navPages={data.navPages}
        categories={data.categories}
      />
    </>
  );
}
