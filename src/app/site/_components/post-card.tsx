// Repent Enterprise — public blog post card (Task 83). Server component.
// Developed and Powered by KINGTECH PLC.
//
// The one card used everywhere a published post appears (home teaser, blog
// index, related posts): cover image when the owner set one, otherwise the
// typographic navy/gold brand card; honest date + reading time; tags link to
// the blog filtered by that tag.
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Clock, Sparkles } from 'lucide-react';
import type { PublicPost } from '@/lib/site/content';

export function formatDate(d: string | Date | null): string {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function typeLabel(type: string): string {
  if (type === 'ANNOUNCEMENT') return 'Announcement';
  if (type === 'GUIDE') return 'Guide';
  return 'Article';
}

export function PostCard({ post, prefix, priority = false }: { post: PublicPost; prefix: string; priority?: boolean }) {
  const href = `${prefix}/blog/${post.slug}`;
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-navy-100 bg-white shadow-sm transition hover:-translate-y-1 hover:border-gold-300 hover:shadow-xl hover:shadow-navy-900/10">
      <Link href={href} className="block" aria-label={post.title}>
        {post.coverImage ? (
          <div className="relative aspect-[16/9] overflow-hidden bg-navy-50">
            <Image
              src={post.coverImage}
              alt={`Cover image for “${post.title}”`}
              fill
              priority={priority}
              sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
              className="object-cover transition duration-500 group-hover:scale-105"
            />
          </div>
        ) : (
          <div className="relative aspect-[16/9] overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800">
            <div aria-hidden="true" className="absolute -right-8 -top-8 h-32 w-32 rounded-full bg-gold-500/15 blur-2xl" />
            <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold-500/40 to-transparent" />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gold-400/30 bg-gold-500/10 px-3 py-1 text-[11px] font-semibold text-gold-300">
                <Sparkles className="h-3 w-3" aria-hidden="true" /> {typeLabel(post.type)}
              </span>
              <span className="line-clamp-3 font-serif text-lg font-extrabold leading-snug text-white">{post.title}</span>
            </div>
          </div>
        )}
      </Link>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-2 text-[11px] font-medium text-navy-400">
          <time dateTime={post.publishedAt ?? undefined}>{formatDate(post.publishedAt)}</time>
          {post.readMinutes > 0 && (
            <span className="flex items-center gap-1">
              <span aria-hidden="true">·</span>
              <Clock className="h-3 w-3" aria-hidden="true" /> {post.readMinutes} min read
            </span>
          )}
        </div>
        <h3 className="mt-1.5 font-serif text-lg font-bold leading-snug tracking-tight text-navy-900">
          <Link href={href} className="transition hover:text-gold-600">{post.title}</Link>
        </h3>
        {post.excerpt && <p className="mt-2 line-clamp-3 text-[13.5px] leading-relaxed text-navy-500">{post.excerpt}</p>}
        {post.tags.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Tags">
            {post.tags.slice(0, 4).map((t) => (
              <li key={t}>
                <Link
                  href={`${prefix}/blog?tag=${encodeURIComponent(t)}`}
                  className="rounded-full bg-navy-50 px-2.5 py-0.5 text-[11px] font-semibold text-navy-600 transition hover:bg-gold-100 hover:text-gold-700"
                >
                  #{t}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-auto pt-4">
          <Link href={href} className="inline-flex items-center gap-1.5 text-[13px] font-bold text-gold-600 transition hover:text-gold-700">
            Read {post.type === 'GUIDE' ? 'the guide' : post.type === 'ANNOUNCEMENT' ? 'the announcement' : 'the article'}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}
