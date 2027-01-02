// Repent Enterprise — public website: BLOG POST DETAIL (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// A published post renders server-side with full SEO: per-post
// generateMetadata (title/description/OG image), JSON-LD BlogPosting +
// BreadcrumbList, author credit (the PERSON who wrote it — Task 82 rule),
// honest reading time, related posts (same tag first) and share intents.
// Unpublished or unknown slugs → 404 (never a draft leak).
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { ArrowLeft, ArrowRight, ChevronRight, Clock, User } from 'lucide-react';
import { resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { getPublishedPostBySlug, listRelatedPosts } from '@/lib/site/content';
import { SiteMarkdown } from '@/components/site/site-markdown';
import { getSiteData, siteHost, sitePrefix, shopHref, staffSignInHref } from '../../_lib';
import { SiteHeader } from '../../_components/site-header';
import { SiteFooter } from '../../_components/site-footer';
import { PostCard, formatDate } from '../../_components/post-card';
import { ShareLinks } from '../../_components/share-links';
import { NewsletterForm } from '../../_components/newsletter-form';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

async function loadPost(slug: string) {
  const org = await resolvePublicOrg().catch(() => null);
  if (!org) return { org: null, post: null };
  const post = await getPublishedPostBySlug(org.id, slug);
  return { org, post };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const { post } = await loadPost(slug);
  if (!post) {
    return { title: 'Post not found', robots: { index: false, follow: false } };
  }
  const description = post.excerpt || `Read “${post.title}” on our blog.`;
  const image = post.coverImage || '/site/og-cover.png';
  return {
    title: `${post.title} — Blog`,
    description,
    openGraph: {
      type: 'article',
      title: post.title,
      description,
      images: [{ url: image, alt: post.title }],
      publishedTime: post.publishedAt ?? undefined,
      authors: post.authorName ? [post.authorName] : undefined,
      tags: post.tags.length > 0 ? post.tags : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description,
      images: [image],
    },
  };
}

function typeLabel(type: string): string {
  if (type === 'ANNOUNCEMENT') return 'Announcement';
  if (type === 'GUIDE') return 'Guide';
  return 'Article';
}

export default async function BlogPostPage({ params }: Params) {
  const { slug } = await params;
  const { org, post } = await loadPost(slug);
  if (!org || !post) notFound();

  const data = await getSiteData();
  const prefix = await sitePrefix();
  const related = await listRelatedPosts(org.id, post, 3);

  // Absolute URL for share/JSON-LD links: the configured public domain when
  // it exists, else the request host (previews still share a working link).
  const host = siteHost() ?? (await headers()).get('x-forwarded-host')?.split(',')[0]?.trim() ?? (await headers()).get('host');
  const postUrl = host ? `https://${host}${prefix}/blog/${post.slug}` : `${prefix}/blog/${post.slug}`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.excerpt || undefined,
    image: post.coverImage ? [post.coverImage] : undefined,
    datePublished: post.publishedAt ?? undefined,
    dateModified: post.updatedAt,
    wordCount: post.body.split(/\s+/).filter(Boolean).length || undefined,
    author: {
      '@type': 'Person',
      name: post.authorName || data.orgName,
    },
    publisher: {
      '@type': 'Organization',
      name: data.orgName,
      logo: { '@type': 'ImageObject', url: '/brand/logo-emblem-640.png' },
    },
    mainEntityOfPage: { '@type': 'WebPage', '@id': postUrl },
    keywords: post.tags.join(', ') || undefined,
  };

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: host ? `https://${host}${prefix}/` : `${prefix}/` },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: host ? `https://${host}${prefix}/blog` : `${prefix}/blog` },
      { '@type': 'ListItem', position: 3, name: post.title },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />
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
        {/* ---------- Post hero ---------- */}
        <article>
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
                  <li><Link href={`${prefix}/blog`} className="transition hover:text-gold-300">Blog</Link></li>
                  <li aria-hidden="true"><ChevronRight className="h-3 w-3" /></li>
                  <li aria-current="page" className="max-w-[200px] truncate font-medium text-navy-100 sm:max-w-xs">{post.title}</li>
                </ol>
              </nav>
              <p className="mt-5 inline-flex items-center gap-2 rounded-full border border-gold-400/30 bg-gold-500/10 px-3 py-1 text-xs font-semibold text-gold-300">
                {typeLabel(post.type)}
              </p>
              <h1 className="mt-4 font-serif text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
                {post.title}
              </h1>
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-navy-200">
                {post.authorName && (
                  <span className="flex items-center gap-1.5">
                    <User className="h-4 w-4 text-gold-400" aria-hidden="true" />
                    <span className="font-semibold text-white">{post.authorName}</span>
                  </span>
                )}
                {post.publishedAt && (
                  <span>
                    Published <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
                  </span>
                )}
                {post.readMinutes > 0 && (
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-gold-400" aria-hidden="true" /> {post.readMinutes} min read
                  </span>
                )}
              </div>
            </div>
          </header>

          {/* ---------- Cover ---------- */}
          {post.coverImage && (
            <div className="mx-auto max-w-4xl px-4 sm:px-6">
              <div className="-mt-0 translate-y-0 overflow-hidden rounded-2xl border border-navy-100 shadow-xl shadow-navy-900/10 sm:-mt-8">
                <Image
                  src={post.coverImage}
                  alt={`Cover image for “${post.title}”`}
                  width={1200}
                  height={675}
                  priority
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          )}

          {/* ---------- Body ---------- */}
          <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-14">
            {post.excerpt && (
              <p className="mb-8 border-l-4 border-gold-500 pl-4 font-serif text-lg leading-relaxed text-navy-700">
                {post.excerpt}
              </p>
            )}
            <SiteMarkdown>{post.body}</SiteMarkdown>

            {/* Tags + share */}
            <div className="mt-10 flex flex-col gap-5 border-t border-navy-100 pt-6">
              {post.tags.length > 0 && (
                <ul className="flex flex-wrap items-center gap-2" aria-label="Tags">
                  {post.tags.map((t) => (
                    <li key={t}>
                      <Link
                        href={`${prefix}/blog?tag=${encodeURIComponent(t)}`}
                        className="rounded-full bg-navy-50 px-3 py-1 text-xs font-semibold text-navy-600 transition hover:bg-gold-100 hover:text-gold-700"
                      >
                        #{t}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <ShareLinks url={postUrl} title={post.title} />
            </div>

            {/* Author credit — the person, then the business. */}
            <div className="mt-8 flex items-center gap-4 rounded-2xl border border-navy-100 bg-navy-50/50 p-5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-gold-400 to-gold-600 font-serif text-lg font-extrabold text-navy-950">
                {(post.authorName || data.orgName).charAt(0)}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-navy-900">{post.authorName || data.orgName}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-navy-500">
                  Writing for {data.orgName} — mother &amp; baby essentials and general merchandise for Ghanaian families.
                </p>
              </div>
            </div>
          </div>
        </article>

        {/* ---------- Related posts ---------- */}
        {related.length > 0 && (
          <section aria-labelledby="related-heading" className="bg-navy-50/60">
            <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
              <div className="flex items-end justify-between gap-4">
                <h2 id="related-heading" className="font-serif text-2xl font-extrabold tracking-tight text-navy-900 sm:text-3xl">
                  Keep reading
                </h2>
                <Link href={`${prefix}/blog`} className="inline-flex items-center gap-1.5 text-[13px] font-bold text-gold-600 transition hover:text-gold-700">
                  All posts <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              <ul className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {related.map((p) => (
                  <li key={p.slug} className="h-full">
                    <PostCard post={p} prefix={prefix} />
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {/* ---------- Newsletter ---------- */}
        <section aria-labelledby="postnews-heading" className="bg-navy-950">
          <div className="mx-auto flex max-w-7xl flex-col items-center gap-5 px-4 py-11 text-center sm:px-6">
            <h2 id="postnews-heading" className="font-serif text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              Enjoyed this? Get the next one by email
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-navy-200">
              New articles, guides and offers — the moment they land.
            </p>
            <NewsletterForm source={`post:${post.slug}`} />
          </div>
        </section>

        {/* ---------- Back to blog ---------- */}
        <div className="bg-white">
          <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
            <Link
              href={`${prefix}/blog`}
              className="inline-flex items-center gap-2 rounded-xl border border-navy-200 px-5 py-2.5 text-sm font-bold text-navy-700 transition hover:border-gold-400 hover:text-gold-700"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All posts &amp; announcements
            </Link>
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
