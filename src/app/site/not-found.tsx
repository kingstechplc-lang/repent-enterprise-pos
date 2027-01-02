// Repent Enterprise — marketing-site 404 (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// Branded not-found for unknown blog slugs and CMS pages (unknown home
// anchors never land here). The layout's honest pre-launch robots policy
// still applies; the KINGSTECH credit keeps its sticky-footer contract.
import Link from 'next/link';
import { shopHref } from './_lib';

export default function SiteNotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-4 py-20 text-center">
        <p className="font-serif text-5xl font-extrabold text-gold-500" aria-hidden="true">404</p>
        <h1 className="mt-4 font-serif text-xl font-bold text-navy-900 sm:text-2xl">We could not find that page</h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-navy-500">
          The article or page you are looking for may have been unpublished, renamed, or never existed.
          Browse our blog and shop instead — everything else is right where it belongs.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/site"
            className="rounded-lg bg-gradient-to-r from-gold-500 to-gold-600 px-5 py-2.5 text-sm font-bold text-navy-950 shadow-sm transition hover:from-gold-400 hover:to-gold-500"
          >
            Back to the home page
          </Link>
          <Link
            href="/site/blog"
            className="rounded-lg bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-800"
          >
            Read the blog
          </Link>
          <Link
            href={shopHref()}
            className="rounded-lg border border-navy-200 px-5 py-2.5 text-sm font-semibold text-navy-700 transition hover:border-gold-400 hover:text-gold-700"
          >
            Shop online
          </Link>
        </div>
      </main>
      <footer className="mt-auto bg-navy-950 px-4 py-4 text-center text-xs text-navy-300">
        Developed and Powered by KINGTECH PLC
      </footer>
    </div>
  );
}
