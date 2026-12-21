// Repent Enterprise — storefront BUNDLE detail page (Task 56).
// Developed and Powered by KINGSTECH PLC.
//
// /shop/b/{slug} on the POS host (clean /b/{slug} on the shop domain — the
// middleware rewrites). Resolves ONLY published, component-based bundles with
// a slug; anything else is an honest 404 (no existence oracle).
//
// Honesty rules (same invariants as the product PDP): the bundle's own price
// is what the customer pays; the struck-through compare-at is the LIVE sum of
// the components' effective prices and renders ONLY when the bundle genuinely
// beats it; availability is the honest AND across stock-tracked components;
// the components list links each item to its OWN product page. Add-to-cart
// addresses the bundle by its `bundle:{slug}` cart slug — the placement
// service reserves each tracked component's real stock.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  getShopConfig,
  listPublicCategories,
  resolvePublicOrg,
  shopSeoBase,
} from '@/lib/ecommerce/catalog';
import { bundleCartSlug, getPublicBundleBySlug } from '@/lib/ecommerce/bundles';
import { formatMoney } from '@/lib/money';
import {
  Breadcrumbs,
  ClosedShop,
  ComingSoon,
  JsonLd,
  ShopFooter,
  ShopHeader,
  StockBadge,
  shopCartCount,
  shopPrefix,
} from '../../_lib';
import { AddToCartForm, ProductGallery } from '../../client-islands';
import { ShareMenu } from '../../client-ui';

export const dynamic = 'force-dynamic';

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const org = await resolvePublicOrg();
  if (!org) return { title: 'Bundle not found' };
  const config = await getShopConfig(org.id);
  if (!config.enabled) return { title: 'Online Shop' };

  const bundle = await getPublicBundleBySlug(org.id, slug);
  if (!bundle) return { title: 'Bundle not found' };

  const title = bundle.seoTitle?.trim() || `${bundle.name} — Bundle`;
  const description =
    bundle.seoDescription?.trim() ||
    (bundle.description ? truncate(bundle.description, 160) : `${bundle.componentCount} products in one deal from ${org.name} — everything inside, one price.`);
  const base = shopSeoBase();
  const cover = bundle.imageUrl;

  return {
    title,
    description,
    ...(base ? { alternates: { canonical: `${base}/b/${bundle.slug}` } } : {}),
    ...(cover
      ? {
          openGraph: {
            type: 'website',
            siteName: `${org.name} Online Shop`,
            title,
            description,
            images: [{ url: cover }],
          },
        }
      : {}),
  };
}

export default async function ShopBundlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) {
    return <ComingSoon org={org} prefix={prefix} />;
  }

  const bundle = await getPublicBundleBySlug(org.id, slug);
  if (!bundle) notFound();

  const categories = await listPublicCategories(org.id);
  const cartCount = await shopCartCount(org.id);

  const symbol = org.currencySymbol || 'GH₵';
  const base = shopSeoBase();
  const hasSaving = bundle.comparePrice !== null && bundle.comparePrice > bundle.price;

  // The bundle's gallery: the cover (admin image or the first component's
  // photo) plus every component's own photo, deduped — real images only.
  const gallery: string[] = [];
  if (bundle.imageUrl) gallery.push(bundle.imageUrl);
  for (const item of bundle.items) {
    if (item.imageUrl && !gallery.includes(item.imageUrl)) gallery.push(item.imageUrl);
  }

  const breadcrumbItems = [{ name: 'Home', href: `${prefix}/` }, { name: 'Savings bundles' }, { name: bundle.name }];

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={categories} prefix={prefix} cartCount={cartCount} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Breadcrumbs items={breadcrumbItems} />

        <div className="mt-6 grid gap-8 lg:grid-cols-2 lg:gap-12">
          {/* Gallery (client island: thumbnail switcher; placeholder when no photos) */}
          <div className="mx-auto w-full max-w-md lg:max-w-none">
            {gallery.length > 0 ? (
              <ProductGallery images={gallery} name={bundle.name} />
            ) : (
              <div
                aria-hidden="true"
                className="flex aspect-square w-full items-center justify-center rounded-2xl bg-gradient-to-br from-amber-100 to-slate-200 text-6xl font-bold text-amber-500"
              >
                {bundle.name.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>

          {/* Bundle info */}
          <div className="flex flex-col">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-600">Bundle deal</p>
            <h1 className="mt-1 text-2xl font-bold leading-tight sm:text-3xl">{bundle.name}</h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>
                {bundle.componentCount} item{bundle.componentCount === 1 ? '' : 's'} included
              </span>
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <p className="text-3xl font-bold text-emerald-700">{formatMoney(bundle.price, symbol)}</p>
              {hasSaving ? (
                <>
                  <p className="text-lg font-semibold text-slate-400 line-through">
                    {formatMoney(bundle.comparePrice!, symbol)}
                  </p>
                  <span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-700">
                    Save {formatMoney(bundle.savings, symbol)} ({bundle.savingsPercent}% off)
                  </span>
                </>
              ) : null}
              <StockBadge inStock={bundle.inStock} />
            </div>

            {bundle.description ? (
              <div className="prose prose-slate mt-6 max-w-none">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">About this bundle</h2>
                {bundle.description.split(/\n+/).filter(Boolean).map((para, i) => (
                  <p key={i} className="text-sm leading-relaxed text-slate-700">{para}</p>
                ))}
              </div>
            ) : null}

            {/* Stage 3 conversion — the cart slug addresses the bundle
                (`bundle:{slug}`); placement reserves each component's stock. */}
            <div className="mt-5">
              <AddToCartForm slug={bundleCartSlug(bundle.slug)} inStock={bundle.inStock} prefix={prefix} />
            </div>

            {/* Link sharing — the bundle's own page link on every platform,
                bundle-branded SEO message, deep link to this exact page. */}
            <div className="mt-3">
              <ShareMenu
                product={{
                  slug: bundle.slug,
                  name: bundle.name,
                  price: bundle.price,
                  comparePrice: bundle.comparePrice,
                  description: bundle.description,
                }}
                symbol={symbol}
                prefix={prefix}
                variant="inline"
                label="Share this bundle"
                orgName={org.name}
                kind="bundle"
                path="b"
              />
            </div>

            {org.phone ? (
              <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
                <h2 className="text-sm font-bold text-emerald-900">Prefer to call?</h2>
                <p className="mt-1 text-sm text-emerald-800">
                  Order directly on{' '}
                  <a
                    href={`tel:${org.phone}`}
                    className="font-bold text-emerald-900 underline decoration-emerald-500 decoration-2 underline-offset-4 hover:text-emerald-700"
                  >
                    {org.phone}
                  </a>{' '}
                  and mention <span className="font-semibold">{bundle.name}</span> — our team will arrange it for you.
                </p>
              </div>
            ) : null}
          </div>
        </div>

        {/* What's inside — every component with its own honest price and a
            link to its own product page. */}
        <section aria-labelledby="whats-inside-heading" className="mt-12">
          <h2 id="whats-inside-heading" className="text-lg font-bold sm:text-xl">
            What&rsquo;s inside
          </h2>
          <p className="text-xs text-slate-500">
            Bought together at one bundle price{hasSaving ? ' — cheaper than buying them separately' : ''}.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {bundle.items.map((item) => (
              <li key={item.productId}>
                {item.slug ? (
                  <Link
                    href={`${prefix}/p/${item.slug}`}
                    className="group flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
                  >
                    <span className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span aria-hidden="true" className="flex h-full w-full items-center justify-center bg-slate-200 text-xl font-bold text-slate-400">
                          {item.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[#0F1D3A] group-hover:text-emerald-800">
                        {item.qty > 1 ? `${item.qty} × ` : ''}{item.name}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {formatMoney(item.price, symbol)} each
                        {item.qty > 1 ? ` · ${formatMoney(item.price * item.qty, symbol)} worth` : ''}
                      </span>
                    </span>
                    <span aria-hidden="true" className="shrink-0 text-emerald-600 opacity-0 transition group-hover:opacity-100">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="h-4 w-4">
                        <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                    <span className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : (
                        <span aria-hidden="true" className="flex h-full w-full items-center justify-center bg-slate-200 text-xl font-bold text-slate-400">
                          {item.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-[#0F1D3A]">
                        {item.qty > 1 ? `${item.qty} × ` : ''}{item.name}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {formatMoney(item.price, symbol)} each
                        {item.qty > 1 ? ` · ${formatMoney(item.price * item.qty, symbol)} worth` : ''}
                      </span>
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </main>

      {/* Product + bundle structured data — real fields only. */}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: bundle.name,
          ...(bundle.description ? { description: truncate(bundle.description, 400) } : {}),
          ...(gallery.length > 0 ? { image: base ? gallery.map((u) => (u.startsWith('http') ? u : `${base}${u}`)) : gallery } : {}),
          offers: {
            '@type': 'Offer',
            priceCurrency: org.currency || 'GHS',
            price: (bundle.price / 100).toFixed(2),
            availability: bundle.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            ...(base ? { url: `${base}/b/${bundle.slug}` } : {}),
            seller: { '@type': 'Organization', name: org.name, ...(org.phone ? { telephone: org.phone } : {}) },
          },
        }}
      />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: breadcrumbItems.map((item, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            name: item.name,
            ...(item.href && base ? { item: `${base}${item.href === `${prefix}/` ? '/' : item.href}` } : {}),
          })),
        }}
      />

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
