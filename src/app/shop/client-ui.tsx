'use client';
// Repent Enterprise — storefront JUMIA-LEVEL experience islands (Stage 8+ UI).
// Developed and Powered by KINGSTECH PLC.
//
// The second (and last) client-side file in the public storefront — the
// marketing-surface upgrade: hero carousel, live search suggestions, cart
// drawer, product quick-view modal, featured swipe rail, scroll-reveal and
// back-to-top. Companion to shop/client-islands.tsx (the transactional forms).
//
// HONESTY RULES (unchanged from the storefront's architecture):
//   - No mock data anywhere: every slide, suggestion, drawer line and modal
//     field is REAL server-supplied data (public catalog/cart projections);
//     prices are pre-formatted server-side or computed from integer pesewas.
//   - Every trigger still works without JS: the cart button is a plain link
//     to the cart page, the search is a plain GET form, quick-view/CTAs are
//     plain links, and carousel slides beyond the first simply stay hidden
//     (the same products remain reachable through the featured rail,
//     category tiles and the catalogue below).
//   - Accessibility: dialogs with focus trap + Escape + scroll lock, aria
//     carousel semantics, reduced-motion honoured in globals.css.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatMoney } from '@/lib/money';
import { announceCartChange, CART_CHANGED_EVENT, postCart, readRecentlyViewed, type CartSummary } from './client-islands';
import type { ShopProduct } from './_lib';

const PRODUCTS_API = '/api/public/shop/products';
const CART_API = '/api/public/shop/cart';
const HERO_SLIDE_MS = 5500;

// ---------------------------------------------------------------------------
// Shared overlay plumbing (modal + drawer): Escape, scroll lock, focus trap
// ---------------------------------------------------------------------------

/** The storefront's scroll container: on desktop (lg+) the shop layout's
 *  fixed-height wrapper scrolls ITSELF (the document is locked by the POS
 *  root layout's lg:overflow-hidden body rule); below lg the window
 *  scrolls naturally. Islands must handle BOTH. */
function shopScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-shop-scroll]');
}

/** Keyboard/scroll-lock lifecycle for a fixed overlay. GATED on `active`:
 *  the effect (and the body scroll lock) only run while the overlay is open —
 *  calling this hook from an always-mounted component must never freeze the
 *  page behind it (caught live in the Task 53 production E2E). Locks BOTH
 *  scrollers (body + the shop wrapper) so the page behind a drawer/modal
 *  cannot keep scrolling on desktop.
 *
 *  Nested overlays (the share menu opens ON TOP of the quick-view modal):
 *  only the TOP overlay reacts to Escape/Tab — closing one must never close
 *  the dialog underneath it. */
const OPEN_OVERLAYS: symbol[] = [];

function useOverlay<T extends HTMLElement>(onClose: () => void, active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    const token = Symbol('overlay');
    OPEN_OVERLAYS.push(token);
    const prevOverflow = document.body.style.overflow;
    const scroller = shopScroller();
    const prevScrollerOverflow = scroller?.style.overflow ?? '';
    document.body.style.overflow = 'hidden';
    if (scroller) scroller.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (OPEN_OVERLAYS[OPEN_OVERLAYS.length - 1] !== token) return; // only the top overlay handles keys
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab' && ref.current) {
        const foci = Array.from(
          ref.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (foci.length === 0) return;
        const first = foci[0];
        const last = foci[foci.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      const idx = OPEN_OVERLAYS.indexOf(token);
      if (idx !== -1) OPEN_OVERLAYS.splice(idx, 1);
      document.body.style.overflow = prevOverflow;
      if (scroller) scroller.style.overflow = prevScrollerOverflow;
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, active]);
  return ref;
}

// ---------------------------------------------------------------------------
// Scroll reveal (progressive enhancement — zero-JS sees full content)
// ---------------------------------------------------------------------------

/** Reveals its children with a soft rise when they scroll into view. Content
 *  is only hidden AFTER this island mounts (JS present), and only when the
 *  element is currently below the fold — above-the-fold content never blinks. */
export function Reveal({ children, className, delay }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Above the fold right now → skip the animation entirely (no flash).
    if (el.getBoundingClientRect().top < window.innerHeight * 0.92) return;
    el.classList.add('reveal-pending');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            el.classList.remove('reveal-pending');
            el.classList.add('reveal-in');
            io.disconnect();
          }
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.06 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      el.classList.remove('reveal-pending', 'reveal-in');
    };
  }, []);

  return (
    <div ref={ref} className={className} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hero carousel — auto-rotating real slides (managed hero copy + featured
// products, all server-supplied). Swipe, dots, arrows, progress bar; pauses
// on hover/focus; honours reduced-motion via globals.css.
// ---------------------------------------------------------------------------

export type HeroSlide = {
  key: string;
  /** Small overline pill, e.g. "WELCOME" / "FEATURED PICK". */
  kicker: string;
  title: string;
  text?: string | null;
  href: string;
  ctaLabel: string;
  /** Pre-formatted server-side ("GH₵ 4.50") — null → no price shown. */
  priceLabel?: string | null;
  /** null → no stock pill; true/false render the honest availability pill. */
  inStock?: boolean | null;
  imageUrl?: string | null;
  /** Brand-intro slides float the emblem; product slides Ken-Burns the photo. */
  emblem?: boolean;
};

const SLIDE_BGS = [
  'bg-gradient-to-br from-[#0F1D3A] via-[#1B2F55] to-[#0F1D3A]',
  'bg-gradient-to-br from-[#0A2A22] via-[#0E4A3A] to-[#0A2A22]',
  'bg-gradient-to-br from-[#31230B] via-[#6D4E16] to-[#31230B]',
];

export function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const startX = useRef<number | null>(null);
  const n = slides.length;
  const auto = n > 1;

  const goTo = useCallback((i: number) => setIndex(((i % n) + n) % n), [n]);

  // Auto-advance as a self-clearing timeout keyed on the current slide: any
  // manual navigation or pause simply restarts (or halts) the timer cleanly.
  useEffect(() => {
    if (!auto || paused) return;
    const t = setTimeout(() => goTo(index + 1), HERO_SLIDE_MS);
    return () => clearTimeout(t);
  }, [index, paused, auto, goTo]);

  return (
    <section
      className="shop-carousel group relative h-[330px] overflow-hidden rounded-2xl ring-1 ring-black/10 sm:h-[380px] lg:h-[420px]"
      role="region"
      aria-roledescription="carousel"
      aria-label={`${n === 1 ? 'Shop highlight' : 'Shop highlights'}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onPointerDown={(e) => {
        startX.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (startX.current === null) return;
        const dx = e.clientX - startX.current;
        startX.current = null;
        if (Math.abs(dx) > 45) goTo(index + (dx < 0 ? 1 : -1));
      }}
    >
      {slides.map((s, i) => {
        const active = i === index;
        return (
          <div
            key={s.key}
            className={`absolute inset-0 transition-all duration-700 ease-out ${
              active ? 'z-10 opacity-100' : 'pointer-events-none opacity-0'
            }`}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${n}: ${s.title}`}
            aria-hidden={!active}
          >
            <div className={`absolute inset-0 ${SLIDE_BGS[i % SLIDE_BGS.length]}`} />
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute -left-16 -top-20 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />
              <div className="absolute -bottom-24 right-10 h-64 w-64 rounded-full bg-gold-300/10 blur-3xl" />
            </div>

            <div className="relative flex h-full items-center">
              <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-6 sm:gap-8 sm:px-10 lg:px-12">
                <div className="flex min-w-0 flex-1 flex-col items-start gap-2 text-white sm:gap-3.5">
                  <span className="rounded-full bg-gold-400 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#231A05] shadow-sm sm:text-[11px]">
                    {s.kicker}
                  </span>
                  <h2 className="line-clamp-3 text-lg font-extrabold leading-tight drop-shadow-sm sm:line-clamp-none sm:text-3xl lg:text-4xl">
                    {s.title}
                  </h2>
                  {s.text ? (
                    <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-slate-200 sm:line-clamp-3 sm:text-sm">
                      {s.text}
                    </p>
                  ) : null}
                  {s.priceLabel ? (
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-extrabold tabular-nums sm:text-2xl">{s.priceLabel}</span>
                      {s.inStock === true ? (
                        <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/30 sm:text-[11px]">
                          In stock
                        </span>
                      ) : null}
                      {s.inStock === false ? (
                        <span className="rounded-full bg-rose-400/10 px-2 py-0.5 text-[10px] font-bold text-rose-300 ring-1 ring-rose-400/30 sm:text-[11px]">
                          Out of stock
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                  <Link
                    href={s.href}
                    tabIndex={active ? 0 : -1}
                    className="group/cta mt-1 inline-flex items-center gap-2 rounded-full bg-emerald-400 px-5 py-2.5 text-xs font-bold text-[#0F1D3A] shadow-lg shadow-emerald-950/40 transition hover:scale-[1.03] hover:bg-emerald-300 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 sm:text-sm"
                  >
                    {s.ctaLabel}
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      className="h-3.5 w-3.5 transition-transform group-hover/cta:translate-x-0.5"
                    >
                      <path d="M5 12h14m-6-6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Link>
                </div>

                {s.imageUrl ? (
                  <div
                    aria-hidden="true"
                    className={`shrink-0 overflow-hidden ${
                      s.emblem
                        ? 'rounded-2xl bg-white/95 p-2.5 ring-1 ring-white/25 drop-shadow-2xl'
                        : 'rounded-xl bg-white/10 p-1.5 ring-1 ring-white/20 sm:rounded-2xl sm:p-2 lg:p-3'
                    } ${
                      s.emblem
                        ? 'h-24 w-24 animate-float-y sm:h-44 sm:w-44 lg:h-56 lg:w-56'
                        : 'h-24 w-24 sm:h-44 sm:w-44 lg:h-52 lg:w-52'
                    }`}
                  >
                    <img
                      src={s.imageUrl}
                      alt=""
                      loading="lazy"
                      className={`h-full w-full object-contain ${
                        s.emblem ? '' : 'bg-white sm:rounded-xl ' + (active ? 'animate-kenburns' : '')
                      }`}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}

      {auto ? (
        <>
          {/* Arrows */}
          <button
            type="button"
            onClick={() => goTo(index - 1)}
            aria-label="Previous slide"
            className="absolute left-2 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-white shadow-lg backdrop-blur-sm transition hover:bg-black/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 sm:left-3 sm:h-9 sm:w-9"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
              <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            aria-label="Next slide"
            className="absolute right-2 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/35 text-white shadow-lg backdrop-blur-sm transition hover:bg-black/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 sm:right-3 sm:h-9 sm:w-9"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
              <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          {/* Dots */}
          <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.key}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`Go to slide ${i + 1}`}
                aria-current={i === index}
                className={`h-2 rounded-full transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 ${
                  i === index ? 'w-6 bg-emerald-400' : 'w-2 bg-white/50 hover:bg-white/80'
                }`}
              />
            ))}
          </div>

          {/* Auto-play progress */}
          <div className="absolute inset-x-0 bottom-0 z-10 h-1 bg-white/10">
            <div
              key={index}
              className={`animate-hero-progress h-full w-full origin-left bg-emerald-400 ${paused ? '[animation-play-state:paused]' : ''}`}
              style={{ '--hero-slide-ms': `${HERO_SLIDE_MS}ms` } as React.CSSProperties}
            />
          </div>
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Live search suggestions — the same plain GET form (works JS-off); with JS,
// a debounced query to the REAL public catalog API fills a suggestion panel.
// ---------------------------------------------------------------------------

type SuggestItem = { slug: string; name: string; brand: string | null; price: number; imageUrl: string | null; rating?: { average: number | null; count: number } };

export function SearchSuggest({
  action,
  prefix,
  symbol,
  placeholder = 'Search products…',
}: {
  action: string;
  prefix: string;
  symbol: string;
  placeholder?: string;
}) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<SuggestItem[]>([]);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setItems([]);
      setTotal(0);
      setOpen(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    const myId = ++reqId.current;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${PRODUCTS_API}?q=${encodeURIComponent(term)}&pageSize=6`);
        const json = await res.json().catch(() => null);
        if (reqId.current !== myId) return; // a newer keystroke already answered
        if (res.ok && json?.ok) {
          setItems((json.data.items ?? []) as SuggestItem[]);
          setTotal(json.data.total ?? 0);
          setOpen(true);
        } else {
          setItems([]);
          setTotal(0);
          setOpen(false); // rate-limited or shop-closed: the plain form remains
        }
      } catch {
        if (reqId.current === myId) setOpen(false);
      } finally {
        if (reqId.current === myId) setLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <form
      action={action}
      method="get"
      role="search"
      className="relative flex min-w-0 w-full flex-1 items-center gap-2 rounded-full bg-white py-1.5 pl-4 pr-1.5 shadow-lg ring-1 ring-black/5"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <label htmlFor="shop-search" className="sr-only">
        Search products
      </label>
      <input
        id="shop-search"
        name="q"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        placeholder={placeholder}
        autoComplete="off"
        className="w-full min-w-0 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
        role="combobox"
        aria-expanded={open}
        aria-controls="shop-suggest-panel"
      />
      <button
        type="submit"
        aria-label="Search"
        className="shrink-0 rounded-full bg-emerald-500 p-2.5 text-white shadow-sm transition hover:scale-105 hover:bg-emerald-600 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" strokeLinecap="round" />
        </svg>
      </button>

      {open ? (
        <div
          id="shop-suggest-panel"
          role="listbox"
          aria-label="Search suggestions"
          className="absolute left-0 right-0 top-full z-50 mt-2 origin-top animate-suggest-in overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl ring-1 ring-slate-200"
        >
          {loading ? (
            <p className="px-4 py-3 text-xs font-medium text-slate-400">Searching…</p>
          ) : items.length === 0 ? (
            <p className="px-4 py-3 text-xs font-medium text-slate-400">
              No products match “{q.trim()}” yet — press Enter to search everything.
            </p>
          ) : (
            <ul>
              {items.map((p) => (
                <li key={p.slug} role="option" aria-selected={false}>
                  <Link
                    href={`${prefix}/p/${p.slug}`}
                    className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-emerald-50 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-emerald-500"
                  >
                    <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                      {p.imageUrl ? (
                        <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-sm font-bold text-slate-300">
                          {p.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-800">{p.name}</span>
                      {p.brand ? <span className="block text-[11px] text-slate-400">{p.brand}</span> : null}
                      {p.rating && p.rating.average !== null && p.rating.count > 0 ? (
                        <span className="block text-[11px]">
                          <span aria-hidden="true" className="tracking-tight text-amber-400">
                            {'★'.repeat(Math.min(5, Math.max(0, Math.round(p.rating.average))))}
                            <span className="text-slate-200">{'★'.repeat(5 - Math.min(5, Math.max(0, Math.round(p.rating.average))))}</span>
                          </span>
                          <span className="ml-1 tabular-nums text-slate-500">{p.rating.average.toFixed(1)} ({p.rating.count})</span>
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-sm font-bold text-emerald-700">{formatMoney(p.price, symbol)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link
            href={`${action}?q=${encodeURIComponent(q.trim())}`}
            className="block border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-center text-xs font-bold text-emerald-700 transition hover:bg-emerald-50"
          >
            {total > 6 ? `See all ${total} results for “${q.trim()}”` : `Search “${q.trim()}”`}
          </Link>
        </div>
      ) : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Cart button + slide-in drawer. JS-off: the plain /cart link. JS-on: opens a
// live drawer backed by the REAL cart API (GET read + the same POST verbs the
// forms use); every mutation refreshes the page so the server badge stays in
// sync, and the CART_CHANGED event from other islands pulses the badge.
// ---------------------------------------------------------------------------

export function CartButton({
  cartHref,
  checkoutHref,
  count,
  symbol,
}: {
  cartHref: string;
  checkoutHref: string;
  count: number;
  symbol: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [liveCount, setLiveCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [pulse, setPulse] = useState(false);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchCart = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(CART_API);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) setCart(json.data.cart as CartSummary);
    } catch {
      // network hiccup: keep the last known state; the full cart page link remains
    } finally {
      setLoading(false);
    }
  }, []);

  const closeDrawer = useCallback(() => setOpen(false), []);
  const panelRef = useOverlay<HTMLElement>(closeDrawer, open);

  // React to cart mutations made elsewhere (quick view, PDP add-to-cart).
  useEffect(() => {
    const onCart = (e: Event) => {
      const detail = (e as CustomEvent<{ cart?: CartSummary }>).detail;
      if (detail?.cart) {
        setLiveCount(detail.cart.itemCount);
        setCart(detail.cart); // freshest truth straight from the server
      }
      setPulse(true);
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
      pulseTimer.current = setTimeout(() => setPulse(false), 500);
    };
    window.addEventListener(CART_CHANGED_EVENT, onCart);
    return () => {
      window.removeEventListener(CART_CHANGED_EVENT, onCart);
      if (pulseTimer.current) clearTimeout(pulseTimer.current);
    };
  }, []);

  const openDrawer = () => {
    setOpen(true);
    void fetchCart();
  };

  const mutate = async (body: Record<string, string>, slug: string) => {
    setBusySlug(slug);
    try {
      const next = await postCart(body);
      announceCartChange(next);
      setLiveCount(next.itemCount);
      router.refresh();
    } catch {
      // honest failures bubble through postCart's throw — surfaced per-line below
    } finally {
      setBusySlug(null);
    }
  };

  const badge = liveCount ?? count;

  return (
    <>
      <Link
        href={cartHref}
        onClick={(e) => {
          e.preventDefault();
          openDrawer();
        }}
        className="relative flex flex-shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium text-white ring-1 ring-white/15 transition hover:bg-emerald-400 hover:text-[#0F1D3A] hover:ring-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
        aria-label={badge > 0 ? `Open cart — ${badge} item${badge === 1 ? '' : 's'}` : 'Open your cart'}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
          <path d="M3 4h2l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h7.9a1.5 1.5 0 0 0 1.5-1.2L20.5 8H6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="9.5" cy="19.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="16.5" cy="19.5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
        <span className="hidden sm:inline">Cart</span>
        {badge > 0 ? (
          <span
            className={`absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-emerald-400 px-1 text-center text-[10px] font-bold leading-[18px] text-[#0F1D3A] ${
              pulse ? 'animate-cart-pop' : ''
            }`}
          >
            {badge > 99 ? '99+' : badge}
          </span>
        ) : null}
      </Link>

      {open ? (
        <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-labelledby="cart-drawer-title">
          <button
            aria-label="Close cart"
            onClick={closeDrawer}
            className="absolute inset-0 h-full w-full cursor-default bg-black/50 backdrop-blur-[2px] animate-in fade-in-0 duration-200"
          />
          <aside
            ref={panelRef}
            className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col bg-white shadow-2xl animate-drawer-in"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 id="cart-drawer-title" className="text-base font-bold text-[#0F1D3A]">
                Your cart
                {badge > 0 ? (
                  <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                    {badge} item{badge === 1 ? '' : 's'}
                  </span>
                ) : null}
              </h2>
              <button
                type="button"
                onClick={closeDrawer}
                aria-label="Close cart"
                className="rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                  <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                </svg>
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {loading && !cart ? (
                <div className="space-y-3" aria-label="Loading your cart">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex animate-pulse gap-3 rounded-xl border border-slate-200 p-3">
                      <div className="h-16 w-16 rounded-lg bg-slate-200" />
                      <div className="flex-1 space-y-2 py-1">
                        <div className="h-3 w-3/4 rounded bg-slate-200" />
                        <div className="h-3 w-1/3 rounded bg-slate-100" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : !cart || cart.lines.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 py-12 text-center">
                  <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-7 w-7">
                      <path d="M3 4h2l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h7.9a1.5 1.5 0 0 0 1.5-1.2L20.5 8H6" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="9.5" cy="19.5" r="1.4" fill="currentColor" stroke="none" />
                      <circle cx="16.5" cy="19.5" r="1.4" fill="currentColor" stroke="none" />
                    </svg>
                  </span>
                  <p className="text-sm font-bold text-slate-800">Your cart is empty</p>
                  <p className="max-w-[220px] text-xs leading-relaxed text-slate-500">
                    Everything you add will appear here — happy browsing!
                  </p>
                  <button
                    type="button"
                    onClick={closeDrawer}
                    className="mt-1 rounded-full bg-emerald-600 px-5 py-2 text-sm font-bold text-white transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                  >
                    Browse products
                  </button>
                </div>
              ) : (
                <ul className="space-y-3">
                  {cart.lines.map((line) => {
                    const busy = busySlug === line.slug;
                    return (
                      <li key={line.slug} className={`rounded-xl border border-slate-200 bg-white p-3 ${busy ? 'opacity-70' : ''}`}>
                        <div className="flex gap-3">
                          <span className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                            {line.imageUrl ? (
                              <img src={line.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              <span aria-hidden="true" className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-xl font-bold text-slate-300">
                                {line.name.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-slate-800">
                              {line.kind === 'bundle' ? (
                                <span className="mr-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-amber-800">Bundle</span>
                              ) : null}
                              {line.name}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {formatMoney(line.unitPrice, symbol)} each{line.unit ? ` · per ${line.unit}` : ''}
                            </p>
                            {line.available && line.promoDiscount != null && line.promoDiscount > 0 && line.promoName ? (
                              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                                🏷️ {line.promoName} — saves {formatMoney(line.promoDiscount, symbol)}
                              </p>
                            ) : line.available && line.promoName && line.promoMinQty ? (
                              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-gold-50 px-2 py-0.5 text-[10px] font-semibold text-gold-800 ring-1 ring-gold-200">
                                🏷️ Add {line.promoMinQty - line.quantity} more for {line.promoName}
                              </p>
                            ) : null}
                            {line.available ? (
                              <div className="mt-2 flex items-center gap-2">
                                <div className="flex items-center rounded-lg border border-slate-300 bg-white">
                                  <button
                                    type="button"
                                    aria-label={`Decrease quantity of ${line.name}`}
                                    disabled={busy}
                                    onClick={() => void mutate({ action: 'update', slug: line.slug, quantity: String(Math.max(1, line.quantity - 1)) }, line.slug)}
                                    className="px-2.5 py-1 text-base font-semibold text-slate-600 transition hover:text-emerald-700 disabled:opacity-50"
                                  >
                                    −
                                  </button>
                                  <span className="min-w-[2rem] border-x border-slate-200 py-1 text-center text-sm tabular-nums" aria-live="polite">
                                    {busy ? '…' : line.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Increase quantity of ${line.name}`}
                                    disabled={busy}
                                    onClick={() => void mutate({ action: 'update', slug: line.slug, quantity: String(Math.min(999, line.quantity + 1)) }, line.slug)}
                                    className="px-2.5 py-1 text-base font-semibold text-slate-600 transition hover:text-emerald-700 disabled:opacity-50"
                                  >
                                    +
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  aria-label={`Remove ${line.name} from cart`}
                                  disabled={busy}
                                  onClick={() => void mutate({ action: 'remove', slug: line.slug }, line.slug)}
                                  className="rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200">
                                No longer available
                              </p>
                            )}
                          </div>
                          <p className="shrink-0 text-sm font-bold text-emerald-700">{formatMoney(line.lineTotal, symbol)}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {cart && cart.lines.length > 0 ? (
              <footer className="space-y-3 border-t border-slate-200 px-5 py-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-600">Items total</span>
                  <span className="text-base font-extrabold text-[#0F1D3A]">{formatMoney(cart.itemsTotal, symbol)}</span>
                </div>
                {/* Task 57 — the live storewide-promotion savings on this cart
                    (server-computed; placement re-validates + snapshots). */}
                {cart.promotions.map((p) => (
                  <div key={p.name} className="flex items-center justify-between text-sm">
                    <span className="min-w-0 truncate font-medium text-emerald-700">🏷️ {p.name}</span>
                    <span className="shrink-0 font-bold text-emerald-700">−{formatMoney(p.discount, symbol)}</span>
                  </div>
                ))}
                {cart.promotionDiscount > 0 ? (
                  <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-2 text-sm ring-1 ring-emerald-200">
                    <span className="font-bold text-emerald-800">You save at checkout</span>
                    <span className="font-extrabold text-emerald-800">{formatMoney(cart.promotionDiscount, symbol)}</span>
                  </div>
                ) : null}
                {cart.unavailableCount > 0 ? (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] font-medium leading-relaxed text-amber-800 ring-1 ring-amber-200">
                    {cart.unavailableCount} item{cart.unavailableCount === 1 ? '' : 's'} in your cart can’t be ordered right now and are excluded from the total.
                  </p>
                ) : null}
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Delivery is quoted at confirmation — pick your area at checkout. You can also choose in-store pickup.
                </p>
                <Link
                  href={checkoutHref}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  Checkout
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-3.5 w-3.5">
                    <path d="M5 12h14m-6-6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </Link>
                <Link
                  href={cartHref}
                  className="flex w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-emerald-400 hover:text-emerald-800"
                >
                  View full cart
                </Link>
              </footer>
            ) : null}
          </aside>
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Quick view — a MODAL on every product card. All data is the REAL public
// product object already rendered on the server (no extra fetch); adding to
// the cart goes through the same honest POST cart API.
// ---------------------------------------------------------------------------

export function QuickViewTrigger({
  product,
  symbol,
  prefix,
}: {
  product: ShopProduct;
  symbol: string;
  prefix: string;
}) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const panelRef = useOverlay<HTMLDivElement>(close, open);

  useEffect(() => {
    if (open) {
      setQty(1);
      setAdded(false);
      setError(null);
      // focus the close button so keyboard users land inside the dialog
      const t = setTimeout(() => closeRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
  }, [open]);

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const cart = await postCart({ action: 'add', slug: product.slug, quantity: String(qty) });
      announceCartChange(cart);
      setAdded(true);
    } catch (err: any) {
      setError(err?.message ?? 'Could not add to cart. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const excerpt = product.description
    ? (() => {
        const clean = product.description.replace(/\s+/g, ' ').trim();
        return clean.length > 280 ? `${clean.slice(0, 279)}…` : clean;
      })()
    : null;
  const image = product.imageUrls[0] ?? null;

  return (
    <>
      <div className="absolute right-2 top-2 z-10 md:translate-y-1 md:opacity-0 md:transition-all md:duration-200 md:group-hover:translate-y-0 md:group-hover:opacity-100 md:group-focus-within:translate-y-0 md:group-focus-within:opacity-100">
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
          aria-label={`Quick view: ${product.name}`}
          className="flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-bold text-[#0F1D3A] shadow-lg ring-1 ring-black/10 backdrop-blur transition hover:bg-emerald-500 hover:text-white active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          Quick view
        </button>
      </div>

      {open ? (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6">
          <button
            aria-label="Close quick view"
            onClick={close}
            className="absolute inset-0 h-full w-full cursor-default bg-black/55 backdrop-blur-[2px] animate-in fade-in-0 duration-200"
          />
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="quickview-title"
            className="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-2xl animate-modal-in sm:max-w-2xl sm:rounded-2xl"
          >
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              aria-label="Close quick view"
              className="absolute right-3 top-3 z-10 rounded-full bg-white/90 p-2 text-slate-600 shadow-md ring-1 ring-slate-200 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>

            <div className="grid sm:grid-cols-2">
              <div className="relative aspect-square overflow-hidden bg-slate-100 sm:rounded-l-2xl">
                {image ? (
                  <img src={image} alt={product.name} className="h-full w-full object-cover" />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-6xl font-bold text-slate-300"
                  >
                    {product.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>

              <div className="flex min-w-0 flex-col gap-2 p-5 sm:gap-2.5 sm:p-6">
                {product.brand ? (
                  <p className="text-[11px] font-bold uppercase tracking-widest text-gold-600">{product.brand}</p>
                ) : null}
                <h3 id="quickview-title" className="text-lg font-bold leading-snug text-[#0F1D3A] sm:text-xl">
                  {product.name}
                </h3>
                <RailStars product={product} />
                <p className="text-xs text-slate-500">
                  {product.categoryName ?? null}
                  {product.unit ? `${product.categoryName ? ' · ' : ''}sold per ${product.unit}` : ''}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2.5">
                  <p className="text-2xl font-extrabold text-emerald-700">{formatMoney(product.price, symbol)}</p>
                  {product.comparePrice && product.comparePrice > product.price ? (
                    <>
                      <p className="text-sm font-semibold text-slate-400 line-through">{formatMoney(product.comparePrice, symbol)}</p>
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                        -{Math.round(((product.comparePrice - product.price) / product.comparePrice) * 100)}%
                      </span>
                    </>
                  ) : null}
                  <span
                    className={
                      product.inStock
                        ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'
                        : 'rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600'
                    }
                  >
                    {product.inStock ? 'In stock' : 'Out of stock'}
                  </span>
                </div>
                {product.flashEndsAt ? (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200">
                    ⚡ Flash Sale ends in <FlashCountdown endsAt={product.flashEndsAt} />
                  </p>
                ) : null}

                {excerpt ? <p className="mt-1 text-sm leading-relaxed text-slate-600">{excerpt}</p> : null}

                <div className="mt-auto pt-4">
                  {!added ? (
                    <>
                      {product.inStock ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="flex items-center rounded-lg border border-slate-300 bg-white">
                            <button
                              type="button"
                              aria-label="Decrease quantity"
                              disabled={busy}
                              onClick={() => setQty((v) => Math.max(1, v - 1))}
                              className="px-3 py-2 text-lg font-semibold text-slate-600 transition hover:text-emerald-700 disabled:opacity-50"
                            >
                              −
                            </button>
                            <span className="min-w-[2.5rem] border-x border-slate-200 py-2 text-center text-sm tabular-nums" aria-live="polite">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label="Increase quantity"
                              disabled={busy}
                              onClick={() => setQty((v) => Math.min(999, v + 1))}
                              className="px-3 py-2 text-lg font-semibold text-slate-600 transition hover:text-emerald-700 disabled:opacity-50"
                            >
                              +
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => void add()}
                            disabled={busy}
                            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {busy ? (
                              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4 animate-spin">
                                <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
                              </svg>
                            ) : (
                              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                                <path d="M3 4h2l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h7.9a1.5 1.5 0 0 0 1.5-1.2L20.5 8H6" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            )}
                            {busy ? 'Adding…' : 'Add to cart'}
                          </button>
                        </div>
                      ) : (
                        <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                          Out of stock — call to order and we can tell you when it returns.
                        </p>
                      )}
                      {error ? (
                        <p className="mt-2 text-sm font-medium text-rose-700" role="alert">
                          {error}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <div className="rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200" role="status">
                      <p className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="h-4 w-4">
                          <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        Added to your cart!
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Link
                          href={`${prefix}/cart`}
                          className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
                        >
                          View cart
                        </Link>
                        <Link
                          href={`${prefix}/checkout`}
                          className="rounded-full bg-[#0F1D3A] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1B2F55]"
                        >
                          Checkout now
                        </Link>
                        <button
                          type="button"
                          onClick={close}
                          className="rounded-full px-4 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
                        >
                          Keep browsing
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href={`${prefix}/p/${product.slug}`}
                      className="flex items-center gap-1 text-xs font-semibold text-emerald-700 transition hover:text-emerald-800 hover:underline hover:underline-offset-4"
                    >
                      View full details
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-3 w-3">
                        <path d="M5 12h14m-6-6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </Link>
                    <ShareMenu product={product} symbol={symbol} prefix={prefix} variant="inline" size="sm" label="Share" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Product link sharing — the customer can send a product's page to friends
// on the major platforms, copy the link, or hand it to the device's native
// share sheet. The shared URL is the product's own PDP link, built from the
// CURRENT origin at click time, so it always opens the exact product page
// on whichever host the shop is browsed from (clean /p/{slug} on the shop
// host via the middleware; /shop/p/{slug} on the POS host) — public, no
// sign-in needed. Platforms render rich previews free from the PDP's
// server-emitted OpenGraph tags (name, description, cover photo).
// ---------------------------------------------------------------------------

type ShareProduct = Pick<ShopProduct, 'slug' | 'name' | 'price'> &
  Partial<Pick<ShopProduct, 'comparePrice' | 'flashEndsAt' | 'brand' | 'categoryName' | 'description' | 'seoDescription' | 'rating'>>;

/** Only one share panel open at a time, shop-wide. */
let closeOpenShareMenu: (() => void) | null = null;

/** Org branding for the SEO share messages — registered once per page by the
 *  ShareOrgBrand island the shop header renders (the header is on every shop
 *  page, so every share button reads a real org name at click time). */
let shareOrgName: string | null = null;

/** Renders nothing; hands the org's real name to every share message. */
export function ShareOrgBrand({ orgName }: { orgName: string }) {
  useEffect(() => {
    shareOrgName = orgName;
  }, [orgName]);
  return null;
}

function buildShareUrl(prefix: string, slug: string, path: 'p' | 'b' = 'p'): string {
  return new URL(`${prefix}/${path}/${slug}`, window.location.origin).href;
}

function shareTruncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** Task 56 — the SEO-HOOKED share message. Built at open time from REAL
 *  server data only — the product's live price (with the struck-through
 *  compare-at when a flash deal is genuinely live), the admin's own SEO
 *  copy, and the APPROVED-review aggregate — and laid out to carry what
 *  link previews and search engines feed on: product name, price, category,
 *  shop name, Ghana, delivery + payment trust markers, and a clear, urgent
 *  CTA to the exact deep link. Nothing fabricated, ever. */
function buildShareMessage(
  p: ShareProduct,
  symbol: string,
  url: string,
  opts: { orgName?: string | null; kind?: 'product' | 'bundle' }
): {
  headline: string; // email subject / first line
  core: string; // full message without the link line
  body: string; // core + CTA link line (WhatsApp/Email bodies)
  short: string; // X-length one-liner (the intent carries the link separately)
} {
  const orgName = opts.orgName?.trim() || shareOrgName;
  const isSale = !!p.comparePrice && p.comparePrice > p.price;
  const price = formatMoney(p.price, symbol);
  const compare = isSale ? formatMoney(p.comparePrice!, symbol) : null;
  const lines: string[] = [];
  if (opts.kind === 'bundle') {
    lines.push(
      isSale
        ? `🔥 BUNDLE DEAL: ${p.name} — ${price} (was ${compare})`
        : `🎁 BUNDLE OFFER: ${p.name} — everything in one deal for ${price}`
    );
  } else if (isSale) {
    lines.push(`🔥 FLASH DEAL: ${p.name} — ${price} (was ${compare})`);
  } else {
    lines.push(`🔥 ${p.name} — ${price}${orgName ? ` at ${orgName}` : ''}`);
  }
  const hook =
    p.seoDescription?.trim() ||
    p.description?.trim() ||
    (p.categoryName ? `Shop ${p.categoryName.toLowerCase()} online${p.brand ? ` — ${p.brand}` : ''}.` : 'Genuine products from a shop you can trust.');
  lines.push(shareTruncate(hook, 140));
  if (p.rating && p.rating.count > 0 && p.rating.average !== null) {
    lines.push(`⭐ Rated ${p.rating.average.toFixed(1)}/5 by ${p.rating.count} verified buyer${p.rating.count === 1 ? '' : 's'}.`);
  }
  lines.push('✅ Genuine products · 🚚 Fast delivery across Ghana · 💳 Pay on delivery.');
  const core = lines.join('\n');
  const body = `${core}\n👉 Order now: ${url}`;
  const short = isSale
    ? `🔥 ${p.name} — ${price} (was ${compare})${orgName ? ` at ${orgName}` : ''}`
    : `🔥 ${p.name} — ${price}${orgName ? ` at ${orgName} Online Shop` : ' — order online'}`;
  return { headline: lines[0], core, body, short };
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.887 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.985 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
    </svg>
  );
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" />
    </svg>
  );
}

function TelegramIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.445-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </svg>
  );
}

export function ShareMenu({
  product,
  symbol,
  prefix,
  variant = 'inline',
  size = 'md',
  label,
  orgName,
  kind = 'product',
  path = 'p',
}: {
  product: ShareProduct;
  symbol: string;
  prefix: string;
  /** 'card' = the hover-revealed icon pill on product cards (sibling of
   *  the quick-view pill); 'inline' = a labelled secondary button (PDP,
   *  quick-view modal footer). */
  variant?: 'card' | 'inline';
  size?: 'md' | 'sm';
  label?: string;
  /** Task 56 — the org's real name for the SEO share message (the header's
   *  ShareOrgBrand island is the shop-wide fallback when omitted). */
  orgName?: string | null;
  /** Task 56 — bundle-branded share (cards on /b/{slug} pages). */
  kind?: 'product' | 'bundle';
  /** Task 56 — which storefront page the deep link opens (/p/{slug} or /b/{slug}). */
  path?: 'p' | 'b';
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const panelRef = useOverlay<HTMLDivElement>(close, open);

  // Focus the close button so keyboard users land inside the dialog (same
  // lifecycle as the quick-view modal).
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => closeRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open]);

  // Registry guard for the single-open rule (StrictMode-safe cleanup).
  useEffect(() => () => {
    if (closeOpenShareMenu === close) closeOpenShareMenu = null;
  }, [close]);

  function openMenu() {
    closeOpenShareMenu?.();
    closeOpenShareMenu = close;
    // Feature-detect + feedback reset at open time — both batch with the
    // setOpen below into ONE render, so the panel (and its native-share cell
    // where the device truly supports it) paints complete on first frame.
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
    setCopied(false);
    setOpen(true);
  }

  // Built at open time from the real origin — never a guess. The message is
  // rebuilt on every open (a flash deal may have started/ended since).
  const url = open ? buildShareUrl(prefix, product.slug, path) : '';
  const priceLabel = formatMoney(product.price, symbol);
  const msg = open ? buildShareMessage(product, symbol, url, { orgName, kind }) : null;
  const text = msg?.core ?? `${product.name} — ${priceLabel}`;

  async function copyLink() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      // http-local previews / older browsers: the honest textarea fallback.
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    if (ok) setCopied(true);
  }

  async function nativeShare() {
    try {
      await navigator.share({ title: product.name, text, url });
      setOpen(false);
    } catch {
      /* the user dismissed the OS sheet — keep the menu open */
    }
  }

  const shareIcon = (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" strokeLinecap="round" />
    </svg>
  );

  const cellCls =
    'flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500';

  const platforms: { key: string; label: string; href: string; icon: React.ReactNode }[] = [
    { key: 'whatsapp', label: 'WhatsApp', icon: <WhatsAppIcon className="h-5 w-5 shrink-0 text-[#25D366]" />, href: `https://wa.me/?text=${encodeURIComponent(msg?.body ?? `${text}\n${url}`)}` },
    { key: 'facebook', label: 'Facebook', icon: <FacebookIcon className="h-5 w-5 shrink-0 text-[#1877F2]" />, href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
    { key: 'x', label: 'X (Twitter)', icon: <XIcon className="h-5 w-5 shrink-0 text-slate-900" />, href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(msg?.short ?? text)}&url=${encodeURIComponent(url)}` },
    { key: 'telegram', label: 'Telegram', icon: <TelegramIcon className="h-5 w-5 shrink-0 text-[#229ED9]" />, href: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}` },
    {
      key: 'email',
      label: 'Email',
      icon: (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5 shrink-0 text-slate-500">
          <rect x="2" y="4" width="20" height="16" rx="2" />
          <path d="m22 7-10 5L2 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
      href: `mailto:?subject=${encodeURIComponent(msg?.headline ?? `Check out "${product.name}"`)}&body=${encodeURIComponent(msg?.body ?? `${text}\n${url}`)}`,
    },
  ];

  return (
    <>
      {variant === 'card' ? (
        // Hover-revealed on md+ (same lifecycle as the quick-view pill),
        // always visible on touch devices.
        <div className="absolute right-2 top-12 z-10 md:translate-y-1 md:opacity-0 md:transition-all md:duration-200 md:group-hover:translate-y-0 md:group-hover:opacity-100 md:group-focus-within:translate-y-0 md:group-focus-within:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              openMenu();
            }}
            aria-label={`Share: ${product.name}`}
            aria-haspopup="dialog"
            className="flex items-center justify-center rounded-full bg-white/95 p-2 text-[#0F1D3A] shadow-lg ring-1 ring-black/10 backdrop-blur transition hover:bg-emerald-500 hover:text-white active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
          >
            {shareIcon}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={openMenu}
          aria-haspopup="dialog"
          className={
            size === 'sm'
              ? 'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-emerald-700 ring-1 ring-slate-300 transition hover:bg-emerald-50 hover:ring-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500'
              : 'flex items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500'
          }
        >
          {shareIcon}
          {label ?? 'Share'}
        </button>
      )}

      {/* Portaled to document.body: revealed sections (.reveal-in) and any
          transformed ancestor must never become the fixed panel's containing
          block — the dialog is always viewport-anchored. */}
      {open
        ? createPortal(
            <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6">
              <button
                aria-label="Close share menu"
                onClick={close}
                className="absolute inset-0 h-full w-full cursor-default bg-black/55 backdrop-blur-[2px] animate-in fade-in-0 duration-200"
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="share-menu-title"
                className="relative w-full rounded-t-2xl bg-white p-5 pb-6 shadow-2xl animate-modal-in sm:max-w-sm sm:rounded-2xl"
              >
                <button
                  ref={closeRef}
                  type="button"
                  onClick={close}
                  aria-label="Close share menu"
                  className="absolute right-3 top-3 rounded-full bg-white/90 p-2 text-slate-600 shadow-md ring-1 ring-slate-200 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                    <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                  </svg>
                </button>

                <h3 id="share-menu-title" className="pr-10 text-base font-bold text-[#0F1D3A]">
                  Share this {kind === 'bundle' ? 'bundle' : 'product'}
                </h3>
                <p className="mt-1 truncate text-sm text-slate-600">
                  {product.name} <span className="text-slate-400">·</span>{' '}
                  <span className="font-semibold text-emerald-700">{priceLabel}</span>
                  {product.comparePrice && product.comparePrice > product.price ? (
                    <span className="ml-1 text-slate-400 line-through">{formatMoney(product.comparePrice, symbol)}</span>
                  ) : null}
                </p>
                <p className="mt-2 truncate rounded-lg bg-slate-100 px-3 py-2 text-[11px] font-medium text-slate-500" title={url}>
                  {url}
                </p>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                  Anyone with this link opens this exact {kind === 'bundle' ? 'bundle' : 'product'} page — no account needed.
                </p>

                {/* Task 56 — the exact SEO-hooked message that travels with the
                    link (preview scrolls; title shows it is verbatim). */}
                <div className="mt-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">The message that goes with it</p>
                  <p
                    className="mt-1 max-h-24 overflow-y-auto whitespace-pre-line rounded-lg bg-emerald-50/70 px-3 py-2 text-[11px] leading-relaxed text-emerald-900/80"
                    title="Exactly what will be shared"
                  >
                    {msg?.body ?? `${text}\n${url}`}
                  </p>
                </div>

                <ul className="mt-4 grid grid-cols-2 gap-2">
                  {platforms.map((p) => (
                    <li key={p.key}>
                      <a
                        href={p.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setOpen(false)}
                        className={cellCls}
                      >
                        {p.icon}
                        <span className="truncate">{p.label}</span>
                      </a>
                    </li>
                  ))}
                  <li>
                    <button type="button" onClick={() => void copyLink()} className={cellCls}>
                      {copied ? (
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-5 w-5 shrink-0 text-emerald-600">
                          <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : (
                        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5 shrink-0 text-slate-500">
                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" strokeLinecap="round" />
                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" strokeLinecap="round" />
                        </svg>
                      )}
                      <span className="truncate" role="status">
                        {copied ? 'Link copied!' : 'Copy link'}
                      </span>
                    </button>
                  </li>
                  {canNativeShare ? (
                    <li>
                      <button type="button" onClick={() => void nativeShare()} className={cellCls}>
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-slate-500">{shareIcon}</span>
                        <span className="truncate">More apps…</span>
                      </button>
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Task 56 — FLASH COUNTDOWN. A tiny live-timer island for the flash strip
// and the PDP's sale banner. Honest by construction: it renders a stable
// "--:--:--" placeholder server- AND client-side until mounted (no
// hydration mismatch, no layout shift), then ticks every second from the
// REAL wall clock against the sale window's end (server-supplied ISO).
// When the window has already passed it shows "Ended" — the caller's own
// reads re-price to regular on the next request, never on the client.
// ---------------------------------------------------------------------------

export function FlashCountdown({ endsAt, className }: { endsAt: string; className?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    // First tick deferred (never setState synchronously in an effect body —
    // no cascading render); the placeholder paints for one frame at most.
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  const end = new Date(endsAt).getTime();
  if (!Number.isFinite(end)) return null;
  if (now === null) {
    // Placeholder until mount — identical on server and first client render.
    return (
      <span className={`tabular-nums ${className ?? ''}`} aria-hidden="true">
        --:--:--
      </span>
    );
  }
  const left = Math.max(0, end - now);
  if (left === 0) return <span className={`tabular-nums ${className ?? ''}`}>Ended</span>;
  const d = Math.floor(left / 86_400_000);
  const h = Math.floor((left % 86_400_000) / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const label = `${d > 0 ? `${d}d ` : ''}${pad(h)}:${pad(m)}:${pad(s)}`;
  return (
    <span
      className={`tabular-nums ${className ?? ''}`}
      aria-label={`Flash sale ends ${new Date(endsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`}
    >
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Featured rail — horizontal snap-scroll row of the same server-rendered
// product cards (passed as children), with desktop arrows. Touch swipes natively.
// ---------------------------------------------------------------------------

export function FeaturedRail({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const scroll = (dir: number) =>
    ref.current?.scrollBy({ left: dir * Math.max(240, ref.current.clientWidth * 0.8), behavior: 'smooth' });

  return (
    <div className="relative">
      <ul
        ref={ref}
        aria-label="Featured products"
        className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth pb-2"
      >
        {children}
      </ul>
      <button
        type="button"
        aria-label="Scroll featured products left"
        onClick={() => scroll(-1)}
        className="absolute -left-4 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#0F1D3A] shadow-lg ring-1 ring-slate-200 transition hover:bg-emerald-500 hover:text-white md:flex"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
          <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Scroll featured products right"
        onClick={() => scroll(1)}
        className="absolute -right-4 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#0F1D3A] shadow-lg ring-1 ring-slate-200 transition hover:bg-emerald-500 hover:text-white md:flex"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
          <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Back-to-top — appears after meaningful scrolling; smooth scroll; reduced
// motion handled by the CSS guard.
// ---------------------------------------------------------------------------
export function BackToTop() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    // Desktop: the shop wrapper scrolls itself; mobile: the window. Track both.
    const check = () => setShow(Math.max(window.scrollY, shopScroller()?.scrollTop ?? 0) > 640);
    check();
    window.addEventListener('scroll', check, { passive: true });
    const scroller = shopScroller();
    scroller?.addEventListener('scroll', check, { passive: true });
    return () => {
      window.removeEventListener('scroll', check);
      scroller?.removeEventListener('scroll', check);
    };
  }, []);

  return (
    <button
      type="button"
      aria-label="Back to top"
      onClick={() => {
        const scroller = shopScroller();
        if (scroller && scroller.scrollTop > 0) scroller.scrollTo({ top: 0, behavior: 'smooth' });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
      className={`fixed bottom-5 right-5 z-40 flex h-10 w-10 items-center justify-center rounded-full bg-[#0F1D3A]/90 text-white shadow-xl ring-1 ring-black/20 backdrop-blur transition-all duration-300 hover:bg-emerald-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 ${
        show ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-4 opacity-0'
      }`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
        <path d="M12 19V5m-6 6 6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Task 54 — RECENTLY VIEWED rail. Purely local browsing history (the slug
// trail lives in THIS browser's localStorage — see client-islands.tsx); the
// products themselves are fetched from the REAL public catalog API by slug,
// so the rail only ever shows what the admin currently publishes. Renders
// nothing until the fetch resolves and nothing at all without JS.
// ---------------------------------------------------------------------------

/** Client-side mirror of the card stars (approved-review aggregate,
 * server-computed; nothing when the product has no rating). */
function RailStars({ product }: { product: ShopProduct }) {
  const { average, count } = product.rating ?? { average: null, count: 0 };
  if (average === null || !Number.isFinite(average) || count <= 0) return null;
  const rounded = Math.min(5, Math.max(0, Math.round(average)));
  return (
    <p
      className="flex items-center gap-1 text-[11px]"
      aria-label={`Rated ${average.toFixed(1)} out of 5 by ${count} customer${count === 1 ? '' : 's'}`}
    >
      <span aria-hidden="true" className="tracking-tight text-amber-400">
        {'★'.repeat(rounded)}
        <span className="text-slate-200">{'★'.repeat(5 - rounded)}</span>
      </span>
      <span className="font-semibold tabular-nums text-slate-600">{average.toFixed(1)}</span>
      <span className="text-slate-400">({count})</span>
    </p>
  );
}

export function RecentlyViewedRail({
  prefix,
  symbol,
  excludeSlug,
  headingId,
}: {
  prefix: string;
  symbol: string;
  excludeSlug?: string;
  headingId?: string;
}) {
  const [products, setProducts] = useState<ShopProduct[] | null>(null);
  const railRef = useRef<HTMLUListElement>(null);
  const scroll = (dir: number) =>
    railRef.current?.scrollBy({ left: dir * Math.max(240, railRef.current.clientWidth * 0.8), behavior: 'smooth' });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const slugs = readRecentlyViewed()
          .filter((s) => s !== excludeSlug)
          .slice(0, 10);
        if (slugs.length === 0) {
          if (!cancelled) setProducts([]);
          return;
        }
        const res = await fetch(`${PRODUCTS_API}?slugs=${encodeURIComponent(slugs.join(','))}&pageSize=10`);
        const json = await res.json().catch(() => null);
        if (!cancelled && res.ok && json?.ok) {
          const bySlug = new Map<string, ShopProduct>((json.data.items as ShopProduct[]).map((p) => [p.slug, p]));
          setProducts(slugs.map((s) => bySlug.get(s)).filter((p): p is ShopProduct => p !== undefined));
        } else if (!cancelled) {
          setProducts([]);
        }
      } catch {
        if (!cancelled) setProducts([]);
      }
    })();
    return () => { cancelled = true; };
  }, [excludeSlug]);

  if (!products || products.length === 0) return null;

  return (
    <section aria-labelledby={headingId ?? 'recently-viewed-heading'} className="mt-10">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 id={headingId ?? 'recently-viewed-heading'} className="text-lg font-bold sm:text-xl">
            Recently viewed
          </h2>
          <p className="text-xs text-slate-500">From your recent browsing on this device.</p>
        </div>
      </div>
      <div className="relative mt-4">
        <ul
          ref={railRef}
          aria-label="Recently viewed products"
          className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth pb-2"
        >
          {products.map((p) => (
            <li key={p.slug} className="group relative min-w-[46%] snap-start sm:min-w-[31%] lg:min-w-[23%]">
              <Link
                href={`${prefix}/p/${p.slug}`}
                className="group/link flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg hover:shadow-emerald-900/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
              >
                <div className="relative aspect-square w-full overflow-hidden bg-slate-100">
                  {p.imageUrls[0] ? (
                    <img
                      src={p.imageUrls[0]}
                      alt={p.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover/link:scale-[1.06]"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-3xl font-bold text-slate-300"
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <p className="text-sm font-semibold leading-snug text-[#0F1D3A] transition-colors group-hover/link:text-emerald-800">{p.name}</p>
                  <RailStars product={p} />
                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    <p className="text-sm font-bold text-emerald-700">{formatMoney(p.price, symbol)}</p>
                    <span
                      className={
                        p.inStock
                          ? 'whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'
                          : 'whitespace-nowrap rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600'
                      }
                    >
                      {p.inStock ? 'In stock' : 'Out of stock'}
                    </span>
                  </div>
                </div>
              </Link>
              <QuickViewTrigger product={p} symbol={symbol} prefix={prefix} />
              <ShareMenu product={p} symbol={symbol} prefix={prefix} variant="card" />
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-label="Scroll recently viewed left"
          onClick={() => scroll(-1)}
          className="absolute -left-4 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#0F1D3A] shadow-lg ring-1 ring-slate-200 transition hover:bg-emerald-500 hover:text-white md:flex"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
            <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Scroll recently viewed right"
          onClick={() => scroll(1)}
          className="absolute -right-4 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#0F1D3A] shadow-lg ring-1 ring-slate-200 transition hover:bg-emerald-500 hover:text-white md:flex"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
            <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </section>
  );
}
