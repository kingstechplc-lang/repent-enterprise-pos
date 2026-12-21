// Repent Enterprise — public storefront shared server components (Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
// Everything here is a SERVER component (no 'use client') so the storefront
// ships almost zero JS: the header, chips, product grid, pagination, sort
// forms and JSON-LD all render on the server straight from the catalog
// service. The only client islands live in shop/client-islands.tsx (forms) and
// shop/client-ui.tsx (the Stage 8+ Jumia-level experience: search
// suggestions, cart drawer, quick-view modal).
//
// Honest behaviours:
//   - Every surface keeps the sticky KINGSTECH credit footer (min-h-dvh flex
//     column; footer mt-auto — sticky on short pages, pushed on long ones).
//   - Availability is a BOOLEAN badge only; money is the server-computed
//     integer-pesewas price rendered with formatMoney.
//   - Links auto-adapt their prefix: on the configured SHOP_HOST they are
//     clean (/p/x, /c/x — the middleware rewrites into /shop/*); anywhere
//     else (POS host, previews) they carry the /shop segment.
import { formatMoney } from '@/lib/money';
import { headers } from 'next/headers';
import Link from 'next/link';
import { shopHost, getShopConfig, listShopSupportContacts, supportWhatsappMessage } from '@/lib/ecommerce/catalog';
import { cartTokenFromCookies, getCartByToken } from '@/lib/ecommerce/cart';
import { shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import { shopCustomerUnreadCount } from '@/lib/ecommerce/customer-notifications';
import type { PublicBundle } from '@/lib/ecommerce/bundles';
import { CartButton, QuickViewTrigger, SearchSuggest, ShareMenu, ShareOrgBrand } from './client-ui';

export type PublicOrgBranding = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  email: string | null;
  currency: string;
  currencySymbol: string;
};

export type ShopProduct = {
  slug: string;
  name: string;
  brand: string | null;
  unit: string;
  price: number; // integer pesewas, server-computed
  // Task 56 — FLASH SALES: `price` is the LIVE sale price when a flash sale
  // genuinely beats the regular price; comparePrice is the struck-through
  // regular (null when not on sale); flashEndsAt drives the countdown.
  comparePrice: number | null;
  flashEndsAt: string | null;
  flashSaleName: string | null;
  description: string | null;
  imageUrl: string | null;
  imageUrls: string[];
  featured: boolean;
  categoryName: string | null;
  categoryId: string | null;
  inStock: boolean;
  // Task 54 — APPROVED-review aggregate (reviews-switch gated server-side):
  // average is null and count 0 when the product has no approved reviews (or
  // reviews are switched off). No client math, no fabricated stars.
  rating: { average: number | null; count: number };
  seoTitle: string | null;
  seoDescription: string | null;
};

export type ShopCategory = {
  id: string;
  name: string;
  slug: string | null;
  parentId: string | null;
  sortOrder: number;
};

/** '' when this request is served on the configured shop host (clean URLs),
 *  '/shop' everywhere else. Await headers() per request — no caching of hosts. */
export async function shopPrefix(): Promise<string> {
  const configured = shopHost();
  if (!configured) return '/shop';
  const h = (await headers()).get('x-forwarded-host') ?? (await headers()).get('host') ?? '';
  const host = h.split(',')[0].trim().toLowerCase();
  return host === configured ? '' : '/shop';
}

/** Cart item count for the header badge — read-only, cookie-scoped, honest:
 *  unavailable lines never inflate the count (they can't be ordered). */
export async function shopCartCount(orgId: string): Promise<number> {
  const token = await cartTokenFromCookies();
  if (!token) return 0;
  try {
    const cart = await getCartByToken(orgId, token);
    return cart.itemCount;
  } catch {
    return 0; // a broken read must never take the whole page down
  }
}

// ---------------------------------------------------------------------------
// Chrome: header, chips nav, footer
// ---------------------------------------------------------------------------

export async function ShopHeader({
  org,
  categories,
  prefix,
  activeCategoryId,
  cartCount,
}: {
  org: PublicOrgBranding;
  categories: ShopCategory[];
  prefix: string;
  activeCategoryId?: string;
  cartCount?: number;
}) {
  // Stage 4: the account chip is server-read right here — every shop page gets
  // it for free and no page needs to fetch the session itself.
  const customer = await shopCustomerFromCookies(org.id).catch(() => null);
  // Task 60 — the customer's own bell: server-read unread count, icon-only so
  // the Task 59 compact row keeps its width on small screens (guests see no
  // bell — in-app notifications are an account feature; guests have SMS).
  const unread = customer ? await shopCustomerUnreadCount(org.id, customer.id).catch(() => 0) : 0;
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0F1D3A] text-white shadow-sm">
      {/* Task 56 — org branding for the SEO share messages (client-side module
          default; every share button on the page reads it at click time). */}
      <ShareOrgBrand orgName={org.name} />
      <div className="mx-auto w-full max-w-6xl px-4">
        {/* Task 59 — ONE compact row on every screen size: brand + live search +
            account + cart side by side (the name text hides only under 420px,
            where the emblem alone carries the brand). On small screens this
            reclaims the tall stacked brand/search rows. */}
        <div className="flex items-center gap-2 py-2 sm:gap-3 sm:py-3">
          <Link href={`${prefix}/`} className="group flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300">
            { }
            <img
              src="/brand/logo-emblem-192.png"
              alt=""
              width={36}
              height={36}
              className="h-8 w-8 rounded-md bg-white/95 object-contain p-0.5 sm:h-9 sm:w-9"
            />
            <span className="hidden min-[420px]:block">
              <span className="block text-sm font-bold leading-tight sm:text-lg">{org.name}</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-400">
                Online Shop
              </span>
            </span>
          </Link>

          {/* Search — a plain GET form under the hood (works with or without
              JavaScript); with JS it gains live suggestions from the real
              public catalog API (client-ui.tsx). Fills the row's middle. */}
          <SearchSuggest action={`${prefix}/search`} prefix={prefix} symbol={org.currencySymbol || 'GH₵'} />

          {/* Account — Stage 4: server-rendered state (signed in or not), a
              plain link either way. */}
          <Link
              href={`${prefix}/account`}
              className="flex flex-shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium text-white ring-1 ring-white/15 transition hover:bg-emerald-400 hover:text-[#0F1D3A] hover:ring-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              aria-label={customer ? 'Your account' : 'Sign in to your account'}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" strokeLinecap="round" />
              </svg>
              <span className="hidden sm:inline">{customer ? customer.name.split(' ')[0] : 'Sign in'}</span>
          </Link>

          {/* Notifications — Task 60: the signed-in customer's own bell with
              the server-read unread badge; a plain link to the notifications
              page (works with or without JavaScript). */}
          {customer ? (
            <Link
              href={`${prefix}/notifications`}
              className="relative flex flex-shrink-0 items-center rounded-full bg-white/10 p-2 text-white ring-1 ring-white/15 transition hover:bg-emerald-400 hover:text-[#0F1D3A] hover:ring-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              aria-label={unread > 0 ? `Your notifications (${unread} unread)` : 'Your notifications'}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {unread > 0 && (
                <span
                  aria-hidden
                  className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-400 px-1 text-[10px] font-bold tabular-nums text-[#0F1D3A]"
                >
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </Link>
          ) : null}

          {/* Cart — a plain link to the cart page without JS; with JS it
              opens the live cart drawer (client-ui.tsx). The count is
              server-rendered from the httpOnly cookie cart. */}
          <CartButton
            cartHref={`${prefix}/cart`}
            checkoutHref={`${prefix}/checkout`}
            count={cartCount ?? 0}
            symbol={org.currencySymbol || 'GH₵'}
          />
        </div>

        {/* Category chips — published categories only; linked when a slug exists. */}
        {categories.length > 0 && (
          <nav aria-label="Product categories" className="-mx-1 flex flex-nowrap items-center gap-1 overflow-x-auto pb-2 sm:pb-2.5">
            <Link
              href={`${prefix}/`}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                activeCategoryId === undefined
                  ? 'bg-emerald-400 text-[#0F1D3A]'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              All products
            </Link>
            {categories.map((c) =>
              c.slug ? (
                <Link
                  key={c.id}
                  href={`${prefix}/c/${c.slug}`}
                  className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition ${
                    activeCategoryId === c.id
                      ? 'bg-emerald-400 text-[#0F1D3A]'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {c.name}
                </Link>
              ) : (
                <span key={c.id} className="whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium text-slate-400">
                  {c.name}
                </span>
              )
            )}
          </nav>
        )}
      </div>
    </header>
  );
}

export async function ShopFooter({
  org,
  prefix,
  categories,
}: {
  org: PublicOrgBranding;
  prefix: string;
  categories?: ShopCategory[];
}) {
  const shopLinks = (categories ?? []).filter((c) => c.slug).slice(0, 6);
  // Task 61 — the admin-managed WhatsApp click-to-chat button: rendered on
  // EVERY storefront page (this footer closes all of them) only when the
  // switch is on and a real active contact exists. Zero JS — plain wa.me
  // links, so the button works even with scripts blocked.
  const [supportConfig, supportContacts] = await Promise.all([
    getShopConfig(org.id).catch(() => null),
    listShopSupportContacts(org.id).catch(() => [] as Awaited<ReturnType<typeof listShopSupportContacts>>),
  ]);
  const showWhatsapp = !!supportConfig?.enabled && !!supportConfig?.supportWhatsapp && supportContacts.length > 0;
  return (
    <>
    {showWhatsapp ? (
      <ShopWhatsappButton contacts={supportContacts} defaultMessage={supportConfig?.supportWhatsappMessage ?? ''} />
    ) : null}
    <footer className="mt-auto bg-[#0F1D3A] text-slate-300">
      <div className="mx-auto w-full max-w-6xl px-4 py-10 text-sm">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand column — real org identity only. */}
          <div>
            <p className="flex items-center gap-2.5">
              <img src="/brand/logo-emblem-192.png" alt="" width={32} height={32} className="h-8 w-8 rounded-md bg-white/95 object-contain p-0.5" />
              <span>
                <span className="block text-base font-bold leading-tight text-white">{org.name}</span>
                <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-400">Online Shop</span>
              </span>
            </p>
            {org.address ? <p className="mt-3 text-xs leading-relaxed">{org.address}</p> : null}
            {org.phone ? (
              <p className="mt-1 text-xs">
                Tel: <a href={`tel:${org.phone}`} className="font-semibold text-emerald-300 transition hover:text-emerald-200">{org.phone}</a>
              </p>
            ) : null}
            {org.email ? <p className="mt-1 text-xs">{org.email}</p> : null}
          </div>

          {/* Shop column — real published categories with slugs. Labelled
              "(footer)" so it never collides with the hero rail's identical
              category nav above (assistive tech + tests must tell them apart). */}
          {shopLinks.length > 0 ? (
            <nav aria-label="Shop categories (footer)">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-400">Shop</p>
              <ul className="mt-3 space-y-1.5 text-xs">
                {shopLinks.map((c) => (
                  <li key={c.id}>
                    <Link href={`${prefix}/c/${c.slug}`} className="transition hover:text-white">{c.name}</Link>
                  </li>
                ))}
                <li>
                  <Link href={`${prefix}/`} className="font-semibold transition hover:text-white">All products →</Link>
                </li>
              </ul>
            </nav>
          ) : null}

          {/* Help column — the honest shop pages. */}
          <nav aria-label="Help and account">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-400">Help</p>
            <ul className="mt-3 space-y-1.5 text-xs">
              <li><Link href={`${prefix}/search`} className="transition hover:text-white">Search products</Link></li>
              <li><Link href={`${prefix}/account`} className="transition hover:text-white">Your account &amp; orders</Link></li>
              <li><Link href={`${prefix}/cart`} className="transition hover:text-white">Your cart</Link></li>
              <li><Link href={`${prefix}/privacy`} className="transition hover:text-white">Privacy notice</Link></li>
            </ul>
          </nav>

          {/* About column — honest service copy. */}
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-400">Our promise</p>
            <p className="mt-3 text-xs leading-relaxed">
              Our online shop is the digital counter of our real shops. Every item is genuine, every price is honest, and
              our team confirms every order personally.
            </p>
            {org.phone ? (
              <a
                href={`tel:${org.phone}`}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-emerald-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-400"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                  <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Order by phone
              </a>
            ) : null}
          </div>
        </div>

        <div className="mt-9 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-white/10 pt-5 text-xs">
          <p>© {new Date().getFullYear()} {org.name}. All rights reserved.</p>
          <p>
            Developed and Powered by <span className="font-semibold text-white">KINGSTECH PLC</span>
          </p>
        </div>
      </div>
      {/* iOS safe area: in installed-PWA contexts the home indicator never overlaps the credit. */}
      <div aria-hidden="true" className="h-[env(safe-area-inset-bottom)] bg-[#0F1D3A]" />
    </footer>
    </>
  );
}

// ---------------------------------------------------------------------------
// Task 61 — the floating WhatsApp click-to-chat button (admin-managed).
// Zero JS: a single contact is one plain wa.me link; several contacts open a
// native <details> menu, each entry its own link. The prefilled message rides
// the ?text= parameter — the customer lands in WhatsApp with the shop's
// greeting already typed. Floats above the footer, respects the iOS safe
// area, and never overlaps content (fixed, bottom-right, aria-labelled).
// ---------------------------------------------------------------------------
function ShopWhatsappButton({
  contacts,
  defaultMessage,
}: {
  contacts: { id: string; label: string; phone: string; message: string | null }[];
  defaultMessage: string;
}) {
  const href = (c: { phone: string; message: string | null }) =>
    `https://wa.me/${c.phone}?text=${encodeURIComponent(supportWhatsappMessage(c.message, defaultMessage))}`;

  const whatsappGlyph = (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-6 w-6">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.26 8.26 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 4.54 0 8.24 3.7 8.24 8.24 0 4.55-3.7 8.24-8.24 8.24Zm4.52-6.16c-.25-.13-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.17.25-.64.8-.78.97-.14.16-.29.18-.54.06-.25-.13-1.05-.39-2-1.23-.73-.66-1.23-1.47-1.38-1.72-.14-.25-.01-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.17.04-.31-.02-.43-.06-.13-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.39 1.01 2.56.13.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.6.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
    </svg>
  );

  return (
    <div
      className="fixed z-50"
      style={{ right: '1rem', bottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
    >
      {contacts.length === 1 ? (
        <a
          href={href(contacts[0])}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Chat with us on WhatsApp — ${contacts[0].label}`}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg shadow-black/25 transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
        >
          {whatsappGlyph}
        </a>
      ) : (
        <details className="relative">
          <summary
            aria-label="Chat with us on WhatsApp"
            className="flex h-14 w-14 cursor-pointer list-none items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg shadow-black/25 transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366] [&::-webkit-details-marker]:hidden"
          >
            {whatsappGlyph}
          </summary>
          <div className="absolute bottom-16 right-0 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <p className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Chat with us on WhatsApp
            </p>
            <ul>
              {contacts.map((c) => (
                <li key={c.id}>
                  <a
                    href={href(c)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium text-slate-800 transition hover:bg-emerald-50"
                  >
                    <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#25D366]/15 text-[#1DA851]">
                      <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                        <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Z" />
                      </svg>
                    </span>
                    {c.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Honest pre-launch / closed states
// ---------------------------------------------------------------------------

export function ComingSoon({ org, prefix }: { org: PublicOrgBranding; prefix: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-white/10 bg-[#0F1D3A] text-white">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-4">
          { }
          <img src="/brand/logo-emblem-192.png" alt="" width={36} height={36} className="h-9 w-9 rounded-md bg-white/95 object-contain p-0.5" />
          <div>
            <p className="text-lg font-bold leading-tight sm:text-xl">{org.name}</p>
            <p className="text-xs font-medium uppercase tracking-widest text-emerald-400">Online Shop</p>
          </div>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-4 py-20 text-center">
        <div className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-10 shadow-sm">
          <h1 className="text-2xl font-bold sm:text-3xl">Our online shop is coming soon</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
            We are preparing our online catalogue. Please check back shortly — our physical shops are open
            and serving you every day.
            {org.phone ? (
              <>
                {' '}Need something now? Call us on{' '}
                <a href={`tel:${org.phone}`} className="font-semibold text-[#0F1D3A] underline decoration-emerald-400 decoration-2 underline-offset-2">{org.phone}</a>.
              </>
            ) : null}
          </p>
        </div>
      </main>
      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}

export function ClosedShop() {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-4 py-20 text-center">
        <h1 className="text-2xl font-bold">Repent Enterprise</h1>
        <p className="mt-3 text-sm text-slate-600">The online shop is not available at the moment. Please check back later.</p>
      </main>
      <footer className="mt-auto bg-[#0F1D3A] px-4 py-4 text-center text-xs text-slate-300">
        Developed and Powered by KINGSTECH PLC
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Catalogue pieces
// ---------------------------------------------------------------------------

export function StockBadge({ inStock }: { inStock: boolean }) {
  return (
    <span
      className={
        inStock
          ? 'whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'
          : 'whitespace-nowrap rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600'
      }
    >
      {inStock ? 'In stock' : 'Out of stock'}
    </span>
  );
}

/** Task 54 — honest star rating display from APPROVED reviews only.
 * Renders NOTHING when there is no aggregate (average null / count 0) — a
 * product without approved reviews shows no stars at all, never a fake 0. */
export function RatingStars({ average, count, size = 'xs' }: { average: number | null; count: number; size?: 'xs' | 'sm' }) {
  if (average === null || !Number.isFinite(average) || count <= 0) return null;
  const rounded = Math.min(5, Math.max(0, Math.round(average)));
  const cls = size === 'sm' ? 'text-sm' : 'text-[11px]';
  return (
    <p
      className={`flex items-center gap-1 ${cls}`}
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

/** Product image square — cover first, honest letter placeholder when none. */
export function ProductImage({ product, className }: { product: ShopProduct; className?: string }) {
  const src = product.imageUrls[0] ?? null;
  if (src) {
    return (
       
      <img
        src={src}
        alt={`${product.name}${product.brand ? ` by ${product.brand}` : ''}`}
        className={`h-full w-full object-cover ${className ?? ''}`}
        loading="lazy"
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className={`flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-3xl font-bold text-slate-300 ${className ?? ''}`}
    >
      {product.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

export function ProductCard({
  product,
  prefix,
  currencySymbol,
  className,
  badgeLabel,
}: {
  product: ShopProduct;
  prefix: string;
  currencySymbol: string;
  className?: string;
  badgeLabel?: string; // Task 54 — optional corner ribbon (e.g. "Top pick"); rendered only when supplied
}) {
  // Task 56 — honest sale visuals: the strike-through + red ribbon appear ONLY
  // when a live flash sale genuinely beats the regular price (server-computed).
  const onSale = !!product.comparePrice && product.comparePrice > product.price;
  const saleOff = onSale ? Math.round(((product.comparePrice! - product.price) / product.comparePrice!) * 100) : null;
  return (
    <li className={`group relative ${className ?? ''}`}>
      <Link
        href={`${prefix}/p/${product.slug}`}
        className="group/link flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg hover:shadow-emerald-900/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
      >
        <div className="relative aspect-square w-full overflow-hidden bg-slate-100">
          <ProductImage product={product} className="transition-transform duration-500 group-hover/link:scale-[1.06]" />
          {badgeLabel ? (
            <span
              aria-label={`${badgeLabel} product`}
              className="absolute left-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-white shadow-md"
            >
              {badgeLabel}
            </span>
          ) : onSale ? (
            <span
                           aria-label={`Flash sale: ${saleOff}% off`}
              className="absolute left-2 top-2 rounded-full bg-rose-600 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-white shadow-md"
            >
              -{saleOff}%
            </span>
          ) : product.featured ? (
            <span
              aria-label="Featured product"
              className="absolute left-2 top-2 rounded-full bg-gold-400 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#231A05] shadow-md"
            >
              Featured
            </span>
          ) : null}
          {/* Soft depth wash on hover — decor only, never hides content. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-emerald-950/15 via-transparent to-transparent opacity-0 transition-opacity duration-300 group-hover/link:opacity-100"
          />
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          {product.brand ? (
            <p className="text-[11px] uppercase tracking-wide text-slate-400">{product.brand}</p>
          ) : null}
          <p className="text-sm font-semibold leading-snug text-[#0F1D3A] transition-colors group-hover/link:text-emerald-800">{product.name}</p>
          <RatingStars average={product.rating?.average ?? null} count={product.rating?.count ?? 0} />
          {product.categoryName ? <p className="text-[11px] text-slate-500">{product.categoryName}</p> : null}
          <div className="mt-auto flex items-center justify-between gap-2 pt-2">
            <p className="min-w-0">
              {onSale ? (
                <>
                  <span className="block text-sm font-bold text-rose-600">{formatMoney(product.price, currencySymbol || 'GH₵')}</span>
                  <span className="block text-[11px] font-medium text-slate-400 line-through">
                    {formatMoney(product.comparePrice!, currencySymbol || 'GH₵')}
                  </span>
                </>
              ) : (
                <span className="text-sm font-bold text-emerald-700">{formatMoney(product.price, currencySymbol || 'GH₵')}</span>
              )}
            </p>
            <StockBadge inStock={product.inStock} />
          </div>
        </div>
      </Link>
      {/* Quick view + link sharing (client islands) — real product data; the
          share pill hands the product's PDP link to WhatsApp/Facebook/X/
          Telegram/Email/copy/native share. */}
      <QuickViewTrigger product={product} symbol={currencySymbol || 'GH₵'} prefix={prefix} />
      <ShareMenu product={product} symbol={currencySymbol || 'GH₵'} prefix={prefix} variant="card" />
    </li>
  );
}

export function ProductGrid({
  products,
  prefix,
  currencySymbol,
  cardClassName,
}: {
  products: ShopProduct[];
  prefix: string;
  currencySymbol: string;
  cardClassName?: string;
}) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4" aria-label="Products">
      {products.map((p) => (
        <ProductCard key={p.slug} product={p} prefix={prefix} currencySymbol={currencySymbol} className={cardClassName} />
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Task 56 — BUNDLE CARD. Same honest rules as the product card: server prices
// (the bundle's own price + the struck-through components sum only when it is
// a genuine saving), boolean availability (ALL components in stock), and the
// link opens the bundle's own page (/b/{slug} — clean on the shop host). The
// share pill hands the same page link to every platform, bundle-branded.
// ---------------------------------------------------------------------------

export function BundleCard({
  bundle,
  prefix,
  currencySymbol,
  className,
}: {
  bundle: PublicBundle;
  prefix: string;
  currencySymbol: string;
  className?: string;
}) {
  const hasSaving = bundle.comparePrice !== null && bundle.comparePrice > bundle.price;
  const cover = bundle.imageUrl;
  return (
    <li className={`group relative ${className ?? ''}`}>
      <Link
        href={`${prefix}/b/${bundle.slug}`}
        className="group/link flex h-full flex-col overflow-hidden rounded-xl border border-amber-200 bg-gradient-to-b from-amber-50/60 to-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-amber-400 hover:shadow-lg hover:shadow-amber-900/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
      >
        <div className="relative aspect-square w-full overflow-hidden bg-slate-100">
          {cover ? (
            <img
              src={cover}
              alt={bundle.name}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 group-hover/link:scale-[1.06]"
            />
          ) : (
            <div
              aria-hidden="true"
              className="flex h-full w-full items-center justify-center bg-gradient-to-br from-amber-100 to-slate-200 text-3xl font-bold text-amber-500"
            >
              {bundle.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <span className="absolute left-2 top-2 rounded-full bg-amber-500 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-white shadow-md">
            Bundle
          </span>
          {hasSaving && bundle.savingsPercent !== null ? (
            <span
              aria-label={`Save ${bundle.savingsPercent}% on this bundle`}
              className="absolute right-2 top-2 rounded-full bg-rose-600 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-white shadow-md"
            >
              -{bundle.savingsPercent}%
            </span>
          ) : null}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="text-sm font-semibold leading-snug text-[#0F1D3A] transition-colors group-hover/link:text-amber-700">{bundle.name}</p>
          <p className="text-[11px] text-slate-500">
            {bundle.componentCount} item{bundle.componentCount === 1 ? '' : 's'} in one deal
          </p>
          <div className="mt-auto flex items-center justify-between gap-2 pt-2">
            <p className="min-w-0">
              <span className="block text-sm font-bold text-emerald-700">{formatMoney(bundle.price, currencySymbol || 'GH₵')}</span>
              {hasSaving ? (
                <span className="block text-[11px] font-medium text-slate-400 line-through">
                  {formatMoney(bundle.comparePrice!, currencySymbol || 'GH₵')}
                </span>
              ) : null}
            </p>
            <StockBadge inStock={bundle.inStock} />
          </div>
        </div>
      </Link>
      <ShareMenu
        product={{
          slug: bundle.slug,
          name: bundle.name,
          price: bundle.price,
          comparePrice: bundle.comparePrice,
          description: bundle.description,
        }}
        symbol={currencySymbol || 'GH₵'}
        prefix={prefix}
        path="b"
        kind="bundle"
        variant="card"
      />
    </li>
  );
}

export function CatalogueEmpty({ title, description }: { title: string; description: string }) {
  return (
    <div className="mt-10 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
      <p className="font-semibold text-slate-700">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{description}</p>
    </div>
  );
}

/** Server-rendered prev/next pagination preserving the current query. */
export function ShopPagination({
  prefix,
  page,
  total,
  pageSize,
  params,
}: {
  prefix: string;
  page: number;
  total: number;
  pageSize: number;
  params: Record<string, string | undefined>;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const build = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '' && k !== 'page') sp.set(k, v);
    sp.set('page', String(p));
    return sp.toString();
  };

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);

  return (
    <nav aria-label="Pagination" className="mt-8 flex items-center justify-between gap-3">
      {page > 1 ? (
        <Link
          href={`${prefix}?${build(page - 1)}`}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-emerald-400 hover:text-emerald-800"
        >
          ← Previous
        </Link>
      ) : (
        <span aria-hidden="true" className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-300">← Previous</span>
      )}
      <p className="text-xs text-slate-500" aria-live="polite">
        Showing {from}–{to} of {total} · Page {page} of {totalPages}
      </p>
      {page < totalPages ? (
        <Link
          href={`${prefix}?${build(page + 1)}`}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-emerald-400 hover:text-emerald-800"
        >
          Next →
        </Link>
      ) : (
        <span aria-hidden="true" className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-300">Next →</span>
      )}
    </nav>
  );
}

/** Breadcrumb trail (also mirrored in BreadcrumbList JSON-LD on each page). */
export function Breadcrumbs({ items }: { items: { name: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((item, i) => (
          <li key={`${item.name}-${i}`} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden="true" className="text-slate-300">/</span>}
            {item.href ? (
              <Link href={item.href} className="transition hover:text-emerald-700">{item.name}</Link>
            ) : (
              <span aria-current="page" className="font-medium text-slate-700">{item.name}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // Server-controlled structured data (no user input reaches raw fields
      // unescaped — JSON.stringify escapes everything else).
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}
