// Repent Enterprise — public website: CUSTOM CMS PAGE (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// The owner's pages (About us, Careers, Delivery policy…) written in Website
// & Content → Pages render here from markdown, with per-page metadata and a
// JSON-LD WebPage entity. Unpublished/unknown slugs → the branded 404 — a
// draft never leaks.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { getPublishedPageBySlug } from '@/lib/site/content';
import { SiteMarkdown } from '@/components/site/site-markdown';
import { getSiteData, siteHost, sitePrefix, shopHref, staffSignInHref } from '../../_lib';
import { SiteHeader } from '../../_components/site-header';
import { SiteFooter } from '../../_components/site-footer';
import { formatDate } from '../../_components/post-card';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

async function loadPage(slug: string) {
  const org = await resolvePublicOrg().catch(() => null);
  if (!org) return null;
  return getPublishedPageBySlug(org.id, slug);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const page = await loadPage(slug);
  if (!page) return { title: 'Page not found', robots: { index: false, follow: false } };
  // The first paragraph of the body is a natural meta description when no
  // excerpt exists — pages carry only title + body by design.
  const firstPara = page.body.split(/\n\n/)[0] ?? '';
  const description = firstPara.replace(/[#*_`>\[\]()!|-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  return {
    title: page.title,
    ...(description ? { description } : {}),
  };
}

export default async function SiteCustomPage({ params }: Params) {
  const { slug } = await params;
  const page = await loadPage(slug);
  if (!page) notFound();

  const data = await getSiteData();
  const prefix = await sitePrefix();
  const host = siteHost();
  const origin = host ? `https://${host}` : '';
  const pageUrl = `${origin}${prefix}/pages/${page.slug}`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: page.title,
    url: pageUrl,
    dateModified: page.updatedAt,
    publisher: { '@type': 'Organization', name: data.orgName },
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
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
        {/* Page hero */}
        <header className="relative overflow-hidden bg-navy-950">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-gold-500/10 blur-3xl" />
            <div className="absolute -right-24 top-24 h-72 w-72 rounded-full bg-gold-400/10 blur-3xl" />
            <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold-500/40 to-transparent" />
          </div>
          <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:py-16">
            <nav aria-label="Breadcrumb" className="text-xs text-navy-300">
              <ol className="flex flex-wrap items-center gap-1.5">
                <li><Link href={`${prefix}/`} className="transition hover:text-gold-300">Home</Link></li>
                <li aria-hidden="true"><ChevronRight className="h-3 w-3" /></li>
                <li aria-current="page" className="max-w-[220px] truncate font-medium text-navy-100">{page.title}</li>
              </ol>
            </nav>
            <h1 className="mt-4 font-serif text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
              {page.title}
            </h1>
            <p className="mt-3 text-[13px] text-navy-300">
              {data.orgName} · last updated <time dateTime={page.updatedAt}>{formatDate(page.updatedAt)}</time>
            </p>
          </div>
        </header>

        {/* Page body */}
        <div className="bg-white">
          <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-14">
            <SiteMarkdown>{page.body}</SiteMarkdown>
            <div className="mt-12 border-t border-navy-100 pt-6">
              <Link
                href={`${prefix}/`}
                className="inline-flex items-center gap-2 rounded-xl border border-navy-200 px-5 py-2.5 text-sm font-bold text-navy-700 transition hover:border-gold-400 hover:text-gold-700"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to the home page
              </Link>
            </div>
          </div>
        </div>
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
