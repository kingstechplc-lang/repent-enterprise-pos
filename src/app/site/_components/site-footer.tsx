// Repent Enterprise — marketing-site footer (Task 79; extracted + CMS-aware in Task 83).
// Developed and Powered by KINGTECH PLC.
//
// Server component, reused by every public page (home, blog, custom pages) so
// the KINGSTECH credit, the shop links and the CMS-managed page links stay
// identical everywhere. Links are prefix-aware (clean /blog on the site host,
// /site/blog in path-based routing).
import Image from 'next/image';
import { Clock, MapPin, MessageCircle, Phone } from 'lucide-react';
import type { NavPage } from '@/lib/site/content';

export function SiteFooter({
  orgName,
  tagline,
  address,
  phone,
  phoneHref,
  whatsappHref,
  staffHref,
  shopHref,
  prefix,
  navPages,
  categories,
}: {
  orgName: string;
  tagline: string;
  address: string | null;
  phone: string | null;
  phoneHref: string | null;
  whatsappHref: string | null;
  staffHref: string;
  /** Task 87 — the shop's address: its own domain when connected
   *  (https://shop.repententerprise.com/), else the path-based /shop. */
  shopHref: string;
  /** '' on the site host, '/site' in path-based routing. */
  prefix: string;
  navPages: NavPage[];
  categories: { name: string; href: string }[];
}) {
  return (
    <footer className="mt-auto bg-navy-950">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-14">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Image
                src="/brand/logo-emblem-640.png"
                alt={`${orgName} logo`}
                width={44}
                height={44}
                className="h-10 w-10 rounded-xl ring-1 ring-gold-400/40"
              />
              <span className="font-serif text-lg font-extrabold tracking-tight text-white">{orgName}</span>
            </div>
            <p className="mt-4 max-w-xs text-[13px] leading-relaxed text-navy-200">{tagline}</p>
          </div>
          <nav aria-label="Explore">
            <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-gold-300">Explore</h2>
            <ul className="mt-4 space-y-2.5 text-[13.5px]">
              <li><a href={`${prefix}/#why`} className="text-navy-200 transition hover:text-gold-300">Why choose us</a></li>
              <li><a href={`${prefix}/#categories`} className="text-navy-200 transition hover:text-gold-300">Categories</a></li>
              <li><a href={`${prefix}/#services`} className="text-navy-200 transition hover:text-gold-300">Our services</a></li>
              <li><a href={`${prefix}/blog`} className="text-navy-200 transition hover:text-gold-300">Blog & news</a></li>
              {navPages.map((p) => (
                <li key={p.slug}>
                  <a href={`${prefix}/pages/${p.slug}`} className="text-navy-200 transition hover:text-gold-300">{p.label}</a>
                </li>
              ))}
              <li><a href={`${prefix}/#faq`} className="text-navy-200 transition hover:text-gold-300">FAQ</a></li>
              <li><a href={`${prefix}/#visit`} className="text-navy-200 transition hover:text-gold-300">Contact us</a></li>
            </ul>
          </nav>
          <nav aria-label="Shop">
            <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-gold-300">Shop</h2>
            <ul className="mt-4 space-y-2.5 text-[13.5px]">
              <li><a href={shopHref} className="text-navy-200 transition hover:text-gold-300">Online catalogue</a></li>
              {categories.slice(0, 4).map((c) => (
                <li key={c.name}><a href={c.href} className="text-navy-200 transition hover:text-gold-300">{c.name}</a></li>
              ))}
            </ul>
          </nav>
          <div>
            <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-gold-300">Get in touch</h2>
            <ul className="mt-4 space-y-3 text-[13.5px] text-navy-200">
              {address && (
                <li className="flex items-start gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gold-400" aria-hidden="true" /> {address}
                </li>
              )}
              {phone && (
                <li>
                  <a href={phoneHref ?? undefined} className="flex items-center gap-2.5 transition hover:text-gold-300">
                    <Phone className="h-4 w-4 shrink-0 text-gold-400" aria-hidden="true" /> {phone}
                  </a>
                </li>
              )}
              {whatsappHref && (
                <li>
                  <a href={whatsappHref} className="flex items-center gap-2.5 transition hover:text-gold-300">
                    <MessageCircle className="h-4 w-4 shrink-0 text-gold-400" aria-hidden="true" /> WhatsApp us
                  </a>
                </li>
              )}
              <li className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-gold-400" aria-hidden="true" />
                Mon–Sat 8am–7pm · Sun 10am–5pm
              </li>
            </ul>
          </div>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-5 text-center text-xs text-navy-300 sm:flex-row sm:px-6 sm:text-left">
          <p>© {new Date().getFullYear()} {orgName}. All rights reserved.</p>
          <p className="flex items-center gap-1.5">
            Developed and Powered by <span className="font-semibold text-gold-300">KINGSTECH PLC</span>
            <a href={staffHref} className="ml-2 text-navy-300 underline decoration-gold-500/50 underline-offset-2 transition hover:text-gold-300">
              Staff sign-in
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
