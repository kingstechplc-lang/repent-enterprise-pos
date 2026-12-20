// Repent Enterprise — public online-shop home (e-commerce Stage 2 storefront,
// rebuilt Stage 8+ with the Jumia-level experience).
// Developed and Powered by KINGSTECH PLC.
//
// Server-rendered straight from the catalog service (the single source of
// truth the public API also serves). Honest states by design:
//   - shop disabled (admin toggle off / pre-launch) → "coming soon" hero;
//   - enabled + nothing published yet → honest empty catalogue;
//   - enabled + published → the Jumia-style composition: category rail +
//     auto-rotating hero carousel + service cards, trust strip, category
//     tiles, featured swipe rail, full catalogue grid with sort + pagination.
// HONESTY: every carousel slide, tile and card is REAL data — the managed
// homepage copy (Stage 7) and the admin-marked featured products only; no
// stock photos, no fake discounts. Prices are server-computed GHS integers,
// availability is an honest BOOLEAN. The interactive layer (carousel, search
// suggestions, cart drawer, quick-view modal) lives in client-ui.tsx and
// degrades to plain links without JavaScript.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  getShopConfig,
  listFlashSaleProducts,
  listPublicCategories,
  listPublicProducts,
  listTopPickedProducts,
  resolvePublicOrg,
  shopSeoBase,
  type PublicProductSort,
} from '@/lib/ecommerce/catalog';
import { listPublicBundles } from '@/lib/ecommerce/bundles';
import {
  listStorefrontPromotions,
  promotionMinQtyText,
  promotionValueText,
  type StorefrontPromotion,
} from '@/lib/ecommerce/promotions';
import { getShopHomeContent } from '@/lib/ecommerce/home-content';
import { formatMoney } from '@/lib/money';
import { db } from '@/lib/db';
import {
  BundleCard,
  CatalogueEmpty,
  ClosedShop,
  ComingSoon,
  JsonLd,
  ProductCard,
  ProductGrid,
  ShopFooter,
  ShopHeader,
  ShopPagination,
  shopCartCount,
  shopPrefix,
} from './_lib';
import { SortSelect } from './client-islands';
import { BackToTop, FeaturedRail, FlashCountdown, HeroCarousel, RecentlyViewedRail, Reveal, type HeroSlide } from './client-ui';

export const dynamic = 'force-dynamic';

const SORTS: PublicProductSort[] = ['featured', 'name', 'price-asc', 'price-desc'];
const PAGE_SIZE = 24;

export async function generateMetadata(): Promise<Metadata> {
  const org = await resolvePublicOrg();
  const enabled = org ? (await getShopConfig(org.id)).enabled : false;
  const base = shopSeoBase();
  if (!org || !enabled || !base) return {};
  return {
    alternates: { canonical: `${base}/` },
    openGraph: {
      type: 'website',
      siteName: `${org.name} Online Shop`,
      title: `${org.name} — Online Shop`,
      description: `Shop our catalogue online${org.phone ? ` or order by phone on ${org.phone}` : ''}.`,
      images: [{ url: '/brand/logo-emblem-640.png', width: 640, height: 640 }],
    },
  };
}

/** Real org identity only. */
function heroTextFallback(org: { phone: string | null }, name: string): string {
  return org.phone
    ? `Browse our catalogue, order online, or call ${org.phone} — fast, friendly service from ${name}.`
    : `Browse our catalogue and order online — fast, friendly service from ${name}.`;
}

export default async function ShopHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) {
    return <ComingSoon org={org} prefix={prefix} />;
  }

  const sp = await searchParams;
  const rawSort = typeof sp.sort === 'string' ? sp.sort : 'featured';
  const sort = (SORTS.includes(rawSort as PublicProductSort) ? rawSort : 'featured') as PublicProductSort;
  const page = Math.max(1, Math.min(1000, parseInt(typeof sp.page === 'string' ? sp.page : '1', 10) || 1));

  const [categories, featured, products, home, zoneFees, topPicks, flash, bundles, promotions] = await Promise.all([
    listPublicCategories(org.id),
    listPublicProducts(org.id, { page: 1, pageSize: 8, featured: true, sort: 'featured' }),
    listPublicProducts(org.id, { page, pageSize: PAGE_SIZE, sort }),
    getShopHomeContent(org.id),
    // Real delivery rates (Stage 6) for the honest service card. A broken
    // read must never take the homepage down — try/catch like shopCartCount.
    db.deliveryZone
      .findMany({ where: { orgId: org.id, active: true }, select: { fee: true } })
      .then((rows) => rows.map((r) => r.fee))
      .catch(() => null as number[] | null),
    // Task 54 — TOP PICKS: the real best sellers (units ordered on
    // non-cancelled online orders). Same honest try/catch: a broken read
    // hides the section, never the page.
    listTopPickedProducts(org.id, { limit: 10, min: 2 }).catch(() => ({ items: [], totalSold: 0 })),
    // Task 56 — FLASH STRIP: the soonest-ending LIVE sale with genuinely
    // discounted, still-published products. Null hides the whole section.
    listFlashSaleProducts(org.id, { limit: 10 }).catch(() => null),
    // Task 56 — SAVINGS BUNDLES: the published multi-item deals. A broken
    // read hides the rail, never the page.
    listPublicBundles(org.id, { limit: 8 }).catch(() => []),
    // Task 57 — PRODUCTS PROMOTIONS: the owner's live storewide promotions
    // (Marketing → Promotions). A broken read hides the section, never the
    // page. Hidden entirely when there is nothing real + linkable to show.
    listStorefrontPromotions(org.id, { limit: 6 }).catch(() => [] as StorefrontPromotion[]),
  ]);

  const cartCount = await shopCartCount(org.id);
  const symbol = org.currencySymbol || 'GH₵';
  const base = shopSeoBase();

  const sluggedCategories = categories.filter((c) => c.slug);

  // ---- Hero slides: the brand slide (always) + up to five REAL featured
  // products (in-stock first). No mock banners, no stock photography.
  const brandSlide: HeroSlide = {
    key: 'welcome',
    kicker: 'Welcome to our online shop',
    title: home.heroTitle ?? 'Everything you love about our shops — online.',
    text: home.heroText ?? heroTextFallback(org, org.name),
    href: `${prefix}/#catalogue`,
    ctaLabel: 'Browse the catalogue',
    imageUrl: '/brand/logo-emblem-640.png',
    emblem: true,
  };
  const featuredForSlides = [...featured.items]
    .sort((a, b) => Number(b.inStock) - Number(a.inStock))
    .slice(0, 5);
  const productSlides: HeroSlide[] = featuredForSlides.map((p) => {
    const blurb = p.description
      ? p.description.replace(/\s+/g, ' ').trim().slice(0, 150)
      : p.categoryName
        ? `From our ${p.categoryName.toLowerCase()} shelf.`
        : `From our shelves at ${org.name}.`;
    return {
      key: `featured-${p.slug}`,
      kicker: 'Featured pick',
      title: p.name,
      text: blurb,
      href: `${prefix}/p/${p.slug}`,
      ctaLabel: 'Shop now',
      priceLabel: formatMoney(p.price, symbol),
      inStock: p.inStock,
      imageUrl: p.imageUrls[0] ?? null,
    };
  });
  const slides = [brandSlide, ...productSlides];

  const minZoneFee = zoneFees && zoneFees.length > 0 ? Math.min(...zoneFees) : null;

  // The hero grid template must FOLLOW the rail: without a rail the carousel
  // would otherwise land in the 210px first column (the squeezed-hero bug the
  // VLM screenshot review caught live in the Task 53 E2E). The template is
  // computed, never conditional-in-markup-only.
  const showRail = sluggedCategories.length >= 3;
  const showAside = !!(org.phone || minZoneFee !== null || org.address);
  const heroGrid = showRail
    ? showAside
      ? 'grid gap-4 lg:grid-cols-[210px_1fr] xl:grid-cols-[210px_1fr_250px]'
      : 'grid gap-4 lg:grid-cols-[210px_1fr]'
    : showAside
      ? 'grid gap-4 xl:grid-cols-[1fr_250px]'
      : 'grid gap-4';

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={categories} prefix={prefix} cartCount={cartCount} />

      {/* Stage 7 — the owner's announcement strip (admin-managed homepage
          content); renders ONLY when the owner actually wrote one. */}
      {home.announcement ? (
        <p
          role="note"
          className="animate-gradient-x bg-gradient-to-r from-emerald-600 via-emerald-500 to-emerald-600 px-4 py-2 text-center text-xs font-semibold text-white sm:text-sm"
        >
          {home.announcement}
        </p>
      ) : null}

      <h1 className="sr-only">{org.name} — Online Shop</h1>

      {/* The Jumia-style hero grid: category rail + auto-rotating carousel +
          service cards. Everything real — categories, featured products,
          org phone, live delivery rates. */}
      <section aria-label="Shop highlights" className="mx-auto w-full max-w-6xl px-4 pt-4 sm:pt-6">
        <div className={heroGrid}>
          {showRail ? (
            <nav
              aria-label="Shop categories"
              className="hidden self-stretch overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-sm lg:block lg:max-h-[420px]"
            >
              <p className="border-b border-slate-100 px-4 py-3 text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                Categories
              </p>
              <ul>
                <li>
                  <Link
                    href={`${prefix}/`}
                    className="group flex items-center justify-between px-4 py-2.5 text-sm font-semibold text-[#0F1D3A] transition hover:bg-emerald-50 hover:text-emerald-800"
                  >
                    All products
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-3.5 w-3.5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-emerald-600">
                      <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Link>
                </li>
                {sluggedCategories.slice(0, 9).map((c) => (
                  <li key={c.id} className="border-t border-slate-100">
                    <Link
                      href={`${prefix}/c/${c.slug}`}
                      className="group flex items-center justify-between px-4 py-2.5 text-sm text-slate-700 transition hover:bg-emerald-50 hover:text-emerald-800"
                    >
                      <span className="truncate">{c.name}</span>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-emerald-600">
                        <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}

          <HeroCarousel slides={slides} />

          {showAside ? (
            <aside className="hidden gap-4 xl:flex xl:flex-col" aria-label="Our services">
              {org.phone ? (
                <div className="flex flex-1 flex-col justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
                      <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <p className="text-sm font-bold text-[#0F1D3A]">Prefer to call?</p>
                  <p className="text-xs leading-relaxed text-slate-500">Our team will happily take your order over the phone.</p>
                  <a href={`tel:${org.phone}`} className="mt-1 text-lg font-extrabold text-emerald-700 transition hover:text-emerald-800">
                    {org.phone}
                  </a>
                </div>
              ) : null}
              {minZoneFee !== null ? (
                <div className="flex flex-1 flex-col justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-100 text-gold-700">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
                      <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="7" cy="18.5" r="1.6" />
                      <circle cx="17.5" cy="18.5" r="1.6" />
                    </svg>
                  </span>
                  <p className="text-sm font-bold text-[#0F1D3A]">Delivery to your area</p>
                  <p className="text-xs leading-relaxed text-slate-500">
                    {minZoneFee === 0
                      ? 'Free delivery available — pick your area at checkout.'
                      : `From ${formatMoney(minZoneFee, symbol)} — pick your area at checkout.`}
                  </p>
                </div>
              ) : org.address ? (
                <div className="flex flex-1 flex-col justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-100 text-gold-700">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
                      <path d="M4 9v10h16V9M2 9l10-6 10 6H2Z" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <p className="text-sm font-bold text-[#0F1D3A]">Pickup from our shop</p>
                  <p className="text-xs leading-relaxed text-slate-500">
                    Choose in-store pickup at checkout{org.address ? ` — ${org.address}.` : '.'}
                  </p>
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>
      </section>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-10 pt-8">
        {/* Task 56 — FLASH SALE strip: the soonest-ending LIVE sale, every
            item the same honest catalogue card (live sale price + struck
            compare-at + red ribbon) with a live countdown on the banner.
            Renders only when a real sale is live — never a fake urgency. */}
        {flash && flash.items.length > 0 ? (
          <section aria-labelledby="flash-heading" className="mb-10 first:mt-0">
            <div className="overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-sm">
              <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-gradient-to-r from-rose-600 via-rose-500 to-amber-500 px-4 py-3 text-white">
                <div className="min-w-0">
                  <h2 id="flash-heading" className="text-base font-extrabold uppercase tracking-wide sm:text-lg">
                    ⚡ Flash Sale
                  </h2>
                  <p className="truncate text-[11px] font-medium text-white/90">
                    {flash.sale.name} — real discounts, while stock lasts.
                  </p>
                </div>
                <p className="shrink-0 rounded-full bg-white/15 px-3 py-1.5 text-sm font-bold tabular-nums ring-1 ring-white/30">
                  Ends in <FlashCountdown endsAt={flash.sale.endsAt} />
                </p>
              </header>
              <div className="bg-rose-50/40 px-3 py-4 sm:px-4">
                <FeaturedRail>
                  {flash.items.map((p) => (
                    <ProductCard
                      key={p.slug}
                      product={p}
                      prefix={prefix}
                      currencySymbol={symbol}
                      className="min-w-[46%] snap-start sm:min-w-[31%] lg:min-w-[23%]"
                    />
                  ))}
                </FeaturedRail>
              </div>
            </div>
          </section>
        ) : null}

        {/* Task 57 — PRODUCTS PROMOTIONS section: the owner's live STOREWIDE
            promotions (Marketing → Promotions), each linking to the exact
            product / category it covers. Real offers only — every card carries
            the promotion's true value (PERCENT % or a fixed GH₵ amount), its
            min-qty rule and its live end date; nothing expired, nothing
            branch-specific (the online shop honors storewide promos). The
            discount is applied automatically at checkout — same math as POS. */}
        {promotions.length > 0 ? (
          <section aria-labelledby="promotions-heading" className="mb-10 first:mt-0">
            <Reveal>
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
                <div>
                  <h2 id="promotions-heading" className="text-lg font-extrabold uppercase tracking-wide sm:text-xl">
                    🏷️ Promotions
                  </h2>
                  <p className="text-xs text-slate-500">
                    Real offers, applied automatically when you check out{promotions.some((p) => p.minQty > 1) ? ' — quantity offers unlock at the required quantity' : ''}.
                  </p>
                </div>
              </div>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {promotions.map((p) => {
                  const href =
                    p.target.kind === 'product'
                      ? `${prefix}/p/${p.target.slug}`
                      : p.target.kind === 'category'
                        ? `${prefix}/c/${p.target.slug}`
                        : `${prefix}/#catalogue`;
                  const minQty = promotionMinQtyText(p.minQty);
                  const endsAt = p.endsAt
                    ? new Date(p.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
                    : null;
                  return (
                    <li key={p.id} className="min-w-0">
                      <Link
                        href={href}
                        className="group relative flex h-full flex-col gap-2 overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-gold-50 p-4 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
                      >
                        <span
                          aria-hidden="true"
                          className="absolute right-3 top-3 rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-extrabold text-white shadow-sm"
                        >
                          {promotionValueText(p, symbol)} OFF
                        </span>
                        {p.target.kind === 'product' && p.target.imageUrl ? (
                          <img
                            src={p.target.imageUrl}
                            alt=""
                            loading="lazy"
                            className="h-16 w-16 rounded-xl border border-slate-200 bg-white object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="flex h-9 w-9 items-center justify-center rounded-xl bg-gold-200 text-sm text-gold-900 shadow-sm"
                          >
                            %
                          </span>
                        )}
                        <span className="min-w-0 pr-14">
                          <span className="block truncate text-sm font-extrabold text-[#0F1D3A] group-hover:text-emerald-800">
                            {p.name}
                          </span>
                          <span className="block truncate text-[11px] font-semibold text-emerald-700">
                            {p.target.kind === 'product' ? `${formatMoney(p.target.price, symbol)}${p.target.unit ? ` / ${p.target.unit}` : ''}` : p.scopeNote}
                          </span>
                        </span>
                        {p.description ? (
                          <span className="line-clamp-2 text-[11px] leading-relaxed text-slate-500">{p.description}</span>
                        ) : null}
                        <span className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold text-slate-500">
                          {minQty ? (
                            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-emerald-200">{minQty}</span>
                          ) : null}
                          {p.endsAt ? (
                            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">
                              Ends {endsAt}
                            </span>
                          ) : (
                            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">Limited-time offer</span>
                          )}
                          <span className="inline-flex items-center gap-1 text-emerald-700 opacity-0 transition group-hover:opacity-100">
                            Shop it
                            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-3 w-3">
                              <path d="M5 12h14m-6-6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Reveal>
          </section>
        ) : null}

        {/* Trust strip — honest service claims only. */}
        <Reveal>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              {
                title: 'Genuine products',
                sub: 'From our real shops',
                icon: (
                  <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                ),
              },
              {
                title: 'Pay on delivery',
                sub: 'Or in person at pickup',
                icon: (
                  <>
                    <path d="M3 6h18v12H3z" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M3 10h18" />
                  </>
                ),
              },
              {
                title: 'Delivery or pickup',
                sub: 'Your choice at checkout',
                icon: (
                  <>
                    <path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx="7" cy="18.5" r="1.6" />
                    <circle cx="17.5" cy="18.5" r="1.6" />
                  </>
                ),
              },
              org.phone
                ? {
                    title: 'Order by phone',
                    sub: org.phone,
                    icon: (
                      <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" strokeLinecap="round" strokeLinejoin="round" />
                    ),
                  }
                : {
                    title: 'Personal service',
                    sub: 'We confirm every order',
                    icon: (
                      <>
                        <path d="M12 21s-7-4.6-9.5-9A5.6 5.6 0 0 1 12 6.2 5.6 5.6 0 0 1 21.5 12c-2.5 4.4-9.5 9-9.5 9Z" strokeLinecap="round" strokeLinejoin="round" />
                      </>
                    ),
                  },
            ].map((item) => (
              <li
                key={item.title}
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md"
              >
                <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                    {item.icon}
                  </svg>
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-bold text-[#0F1D3A]">{item.title}</span>
                  <span className="block truncate text-[11px] text-slate-500">{item.sub}</span>
                </span>
              </li>
            ))}
          </ul>
        </Reveal>

        {/* Shop by category — real published categories with slugs only. */}
        {sluggedCategories.length >= 2 ? (
          <section aria-labelledby="categories-heading" className="mt-10">
            <Reveal>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 id="categories-heading" className="text-lg font-bold sm:text-xl">
                    Shop by category
                  </h2>
                  <p className="text-xs text-slate-500">Straight from our shelves.</p>
                </div>
              </div>
              <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {sluggedCategories.slice(0, 12).map((c, i) => (
                  <li key={c.id}>
                    <Link
                      href={`${prefix}/c/${c.slug}`}
                      className={`group flex h-full flex-col justify-between gap-2 rounded-2xl border border-slate-200 p-4 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg ${
                        [
                          'bg-emerald-50/70',
                          'bg-gold-50',
                          'bg-navy-50',
                          'bg-rose-50',
                          'bg-amber-50',
                          'bg-teal-50',
                        ][i % 6]
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-9 w-9 items-center justify-center rounded-xl text-sm font-extrabold shadow-sm ${
                          [
                            'bg-emerald-200 text-emerald-900',
                            'bg-gold-200 text-gold-900',
                            'bg-navy-200 text-navy-900',
                            'bg-rose-200 text-rose-900',
                            'bg-amber-200 text-amber-900',
                            'bg-teal-200 text-teal-900',
                          ][i % 6]
                        }`}
                      >
                        {c.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span>
                        <span className="block truncate text-sm font-bold text-[#0F1D3A] group-hover:text-emerald-800">{c.name}</span>
                        <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 opacity-0 transition group-hover:opacity-100">
                          Browse
                          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-3 w-3">
                            <path d="M5 12h14m-6-6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Reveal>
          </section>
        ) : null}

        {/* Featured — the owner-marked picks on a swipeable rail (same honest
            cards as the catalogue, with quick view). */}
        {featured.items.length > 0 && (
          <section aria-labelledby="featured-heading" className="mt-10">
            <Reveal>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 id="featured-heading" className="text-lg font-bold sm:text-xl">
                    {home.featuredTitle ?? 'Featured'}
                  </h2>
                  <p className="text-xs text-slate-500">Hand-picked by our team.</p>
                </div>
                <Link
                  href={`${prefix}/#catalogue`}
                  className="shrink-0 text-xs font-bold text-emerald-700 transition hover:text-emerald-800 hover:underline hover:underline-offset-4"
                >
                  View all →
                </Link>
              </div>
              <div className="mt-4">
                <FeaturedRail>
                  {featured.items.map((p) => (
                    <ProductCard
                      key={p.slug}
                      product={p}
                      prefix={prefix}
                      currencySymbol={symbol}
                      className="min-w-[46%] snap-start sm:min-w-[31%] lg:min-w-[23%]"
                    />
                  ))}
                </FeaturedRail>
              </div>
            </Reveal>
          </section>
        )}

        {/* Top picks (Task 54) — the shop's REAL best sellers, ranked by
            units actually ordered. Renders only when at least two sold
            products are still published — never a fabricated popularity. */}
        {topPicks.items.length > 0 && (
          <section aria-labelledby="toppicks-heading" className="mt-10">
            <Reveal>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 id="toppicks-heading" className="text-lg font-bold sm:text-xl">
                    Top picks
                  </h2>
                  <p className="text-xs text-slate-500">What our customers order most — straight from our real sales.</p>
                </div>
              </div>
              <div className="mt-4">
                <FeaturedRail>
                  {topPicks.items.map((p) => (
                    <ProductCard
                      key={p.slug}
                      product={p}
                      prefix={prefix}
                      currencySymbol={symbol}
                      badgeLabel="Top pick"
                      className="min-w-[46%] snap-start sm:min-w-[31%] lg:min-w-[23%]"
                    />
                  ))}
                </FeaturedRail>
              </div>
            </Reveal>
          </section>
        )}

        {/* Savings bundles (Task 56) — published multi-item deals at one
            price. The struck-through compare-at is the live components sum
            and shows ONLY when the bundle genuinely beats it. */}
        {bundles.length > 0 && (
          <section aria-labelledby="bundles-heading" className="mt-10">
            <Reveal>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 id="bundles-heading" className="text-lg font-bold sm:text-xl">
                    Savings bundles
                  </h2>
                  <p className="text-xs text-slate-500">Multi-item deals — everything inside, one price.</p>
                </div>
              </div>
              <div className="mt-4">
                <FeaturedRail>
                  {bundles.map((b) => (
                    <BundleCard
                      key={b.slug}
                      bundle={b}
                      prefix={prefix}
                      currencySymbol={symbol}
                      className="min-w-[46%] snap-start sm:min-w-[31%] lg:min-w-[23%]"
                    />
                  ))}
                </FeaturedRail>
              </div>
            </Reveal>
          </section>
        )}

        {/* Recently viewed (Task 54) — this browser's own trail, real
            products only (fetched by slug from the public catalog API).
            Client island: renders nothing without history or JS. */}
        <RecentlyViewedRail prefix={prefix} symbol={symbol} />

        {/* Catalogue */}
        <section aria-labelledby="catalogue-heading" id="catalogue" className="mt-12 scroll-mt-24">
          <Reveal>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="catalogue-heading" className="text-lg font-bold sm:text-xl">
                  Our Products
                </h2>
                <p className="text-xs text-slate-500">
                  {products.total === 0
                    ? 'The catalogue is being curated.'
                    : `${products.total} product${products.total === 1 ? '' : 's'} published`}
                </p>
              </div>
              {products.items.length > 0 && (
                <SortSelect
                  value={sort}
                  action={`${prefix}/`}
                  hidden={page > 1 ? { page: String(page) } : {}}
                />
              )}
            </div>
            <div className="mt-4">
              {products.items.length === 0 ? (
                <CatalogueEmpty
                  title="No products published yet"
                  description="Our team is curating the catalogue — items will appear here as they are published."
                />
              ) : (
                <>
                  <ProductGrid products={products.items} prefix={prefix} currencySymbol={symbol} />
                  <ShopPagination
                    prefix={`${prefix}/`}
                    page={products.page}
                    total={products.total}
                    pageSize={products.pageSize}
                    params={{ sort }}
                  />
                </>
              )}
            </div>
          </Reveal>
        </section>
      </main>

      <BackToTop />

      {/* Organization structured data — real org fields only. */}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: org.name,
          url: base ? `${base}/` : undefined,
          logo: base ? `${base}/brand/logo-emblem-640.png` : '/brand/logo-emblem-640.png',
          telephone: org.phone ?? undefined,
          email: org.email ?? undefined,
          address: org.address ?? undefined,
        }}
      />

      <ShopFooter org={org} prefix={prefix} categories={categories} />
    </div>
  );
}
