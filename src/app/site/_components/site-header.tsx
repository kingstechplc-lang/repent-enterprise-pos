'use client';
// Repent Enterprise — marketing-site header (Task 79).
// Developed and Powered by KINGSTECH PLC.
//
// Sticky brand header: emblem + wordmark, section anchors, the two actions
// that matter (Shop Online → storefront, Staff sign-in → POS) and a mobile
// sheet menu. Gains a shadow + solid background once the page is scrolled.
//
// Task 86: the mobile sheet is PORTALED to document.body. It used to render
// inside this <header>, and a scrolled header carries backdrop-blur — a
// backdrop-filter, which makes the header a CONTAINING BLOCK for its
// fixed-position descendants — so the `fixed inset-0` sheet collapsed into
// the header's own short box and its contents looked hidden (the reported
// side-menu bug). At the body level the sheet is always viewport-anchored,
// exactly like the shop's quick-view/share dialogs (see client-ui.tsx).
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { Menu, Phone, ShoppingBag, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type SiteNavLink = { href: string; label: string };

const NAV: SiteNavLink[] = [
  { href: '#why', label: 'Why us' },
  { href: '#categories', label: 'Categories' },
  { href: '#services', label: 'Services' },
  { href: '#reviews', label: 'Reviews' },
  { href: '#faq', label: 'FAQ' },
  { href: '#visit', label: 'Contact' },
];

export function SiteHeader({
  orgName,
  phone,
  staffHref,
  shopHref = '/shop',
  prefix = '',
  extraNav = [],
  announcement = null,
}: {
  orgName: string;
  phone: string | null;
  staffHref: string;
  /** Task 87 — the shop's address: its own domain when connected
   *  (https://shop.repententerprise.com/), else the path-based /shop. */
  shopHref?: string;
  /** '' on the site host, '/site' in path-based routing. */
  prefix?: string;
  /** CMS-managed links (blog, custom pages) appended to the static nav. */
  extraNav?: SiteNavLink[];
  /** The owner's announcement-strip override, when set. */
  announcement?: string | null;
}) {
  const nav = [...NAV, ...extraNav];
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const phoneHref = phone ? `tel:${phone.replace(/\s+/g, '')}` : null;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // While the sheet is open it behaves like the modal it claims to be
  // (role="dialog" aria-modal): the page behind must not scroll, Escape
  // closes it, focus starts on its Close button and returns to the toggle.
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      toggleRef.current?.focus();
    };
  }, [open]);

  return (
    <header
      className={`sticky top-0 z-40 transition-all duration-300 ${
        scrolled ? 'bg-navy-950/95 shadow-lg shadow-navy-950/40 backdrop-blur' : 'bg-navy-950'
      }`}
    >
      {/* Announcement strip — the conversion headline, always visible; the
          owner's announcement (Website & Content → Settings) overrides it. */}
      <div className="bg-gradient-to-r from-gold-500 via-gold-400 to-gold-500 text-navy-950">
        <div className="mx-auto flex max-w-7xl items-center justify-center gap-2 px-4 py-1.5 text-[11px] font-semibold sm:text-xs">
          <ShoppingBag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {announcement ??
              'Shop online — fast delivery across Ghana · Pay with Mobile Money, card or cash on delivery'}
          </span>
          {phone && (
            <a href={`tel:${phone.replace(/\s+/g, '')}`} className="ml-1 hidden items-center gap-1 sm:flex hover:underline">
              <Phone className="h-3.5 w-3.5" aria-hidden="true" /> {phone}
            </a>
          )}
        </div>
      </div>

      <nav aria-label="Main navigation" className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
        <a href={`${prefix}/`} className="flex items-center gap-2.5" aria-label={`${orgName} — home`}>
          <Image
            src="/brand/logo-emblem-640.png"
            alt={`${orgName} logo`}
            width={44}
            height={44}
            className="h-10 w-10 rounded-xl shadow-sm ring-1 ring-gold-400/40"
            priority
          />
          <span className="leading-tight">
            <span className="block font-serif text-lg font-extrabold tracking-tight text-white">{orgName}</span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.18em] text-gold-300">
              Provisions · Books · Babycare · Ghana
            </span>
          </span>
        </a>

        <ul className="hidden items-center gap-1 lg:flex">
          {nav.map((n) => (
            <li key={n.href}>
              <a
                href={n.href}
                className="rounded-lg px-3 py-2 text-sm font-medium text-navy-100 transition hover:bg-white/5 hover:text-gold-300"
              >
                {n.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-2">
          <Button
            asChild
            className="hidden bg-gradient-to-r from-gold-500 to-gold-600 font-semibold text-navy-950 shadow-md hover:from-gold-400 hover:to-gold-500 sm:inline-flex"
          >
            <a href={shopHref}>
              <ShoppingBag className="h-4 w-4" aria-hidden="true" /> Shop Online
            </a>
          </Button>
          <a
            href={staffHref}
            className="hidden rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-navy-100 transition hover:border-gold-400/50 hover:text-gold-300 md:block"
          >
            Staff sign-in
          </a>
          <button
            ref={toggleRef}
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            aria-expanded={open}
            className="rounded-lg p-2 text-navy-100 transition hover:bg-white/5 lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </nav>

      {/* Mobile sheet menu — portaled to document.body (see the header
          comment): never a descendant of the backdrop-filtered header. */}
      {open && createPortal(
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-navy-950/70 backdrop-blur-sm animate-in fade-in-0 duration-200" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 right-0 flex w-full max-w-xs flex-col bg-navy-900 shadow-2xl ring-1 ring-white/10 animate-drawer-in">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
              <span className="font-serif text-base font-extrabold text-white">{orgName}</span>
              <button
                ref={closeRef}
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                className="rounded-lg p-2 text-navy-100 transition hover:bg-white/5"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ul className="flex-1 overflow-y-auto px-2 py-3" style={{ scrollbarWidth: 'thin' }}>
              {nav.map((n) => (
                <li key={n.href}>
                  <a
                    href={n.href}
                    onClick={() => setOpen(false)}
                    className="block rounded-lg px-3 py-3 text-sm font-medium text-navy-100 transition hover:bg-white/5 hover:text-gold-300"
                  >
                    {n.label}
                  </a>
                </li>
              ))}
            </ul>
            {phone && (
              <div className="px-3 pb-2 text-[13px] text-navy-200">
                <a href={phoneHref ?? '#'} className="flex items-center gap-2 rounded-lg px-1 py-1.5 transition hover:text-gold-300">
                  <Phone className="h-4 w-4 text-gold-400" aria-hidden="true" /> Call {phone}
                </a>
                <p className="px-1 py-1.5">Mon–Sat 8am–7pm · Sun 10am–5pm</p>
              </div>
            )}
            {!phone && (
              <div className="px-4 pb-2 text-[13px] text-navy-200">
                <p className="py-1.5">Mon–Sat 8am–7pm · Sun 10am–5pm</p>
              </div>
            )}
            <div className="space-y-2 border-t border-white/10 p-4">
              <Button asChild className="w-full bg-gradient-to-r from-gold-500 to-gold-600 font-semibold text-navy-950 hover:from-gold-400 hover:to-gold-500">
                <a href={shopHref} onClick={() => setOpen(false)}>
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" /> Shop Online
                </a>
              </Button>
              <a
                href={staffHref}
                className="block rounded-lg border border-white/15 px-3 py-2.5 text-center text-xs font-medium text-navy-100 transition hover:border-gold-400/50 hover:text-gold-300"
              >
                Staff sign-in
              </a>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </header>
  );
}
