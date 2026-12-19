// Repent Enterprise — storefront product detail page (e-commerce Stage 2).
// Developed and Powered by KINGTECH PLC.
//
// /shop/p/{slug} on the POS host (clean /p/{slug} on the shop domain — the
// middleware rewrites). Resolves ONLY published, active products; anything
// else is an honest 404 (no existence oracle for hidden products).
//
// Public projection invariants hold end-to-end: server-computed GHS price,
// availability as an honest BOOLEAN, multi-image gallery (cover first), and
// NEVER cost/supplier/reorder/stock figures. Metadata uses the admin-authored
// SEO copy when present; Product + BreadcrumbList structured data is emitted
// with real fields only (availability mirrors the badge; offers carry the
// org currency). Conversion (Stage 3): add-to-cart → cart → order-intent
// placement (staff confirm by phone); calling to order remains a secondary
// honest path when the org phone is set.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  getPublicProductBySlug,
  getShopConfig,
  listPublicCategories,
  resolvePublicOrg,
  shopSeoBase,
} from '@/lib/ecommerce/catalog';
import { productReviewsForSlug } from '@/lib/ecommerce/reviews';
import { shopCustomerFromCookies } from '@/lib/ecommerce/customers';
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
import { AddToCartForm, ProductGallery, ReviewForm } from '../../client-islands';

export const dynamic = 'force-dynamic';

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const org = await resolvePublicOrg();
  if (!org) return { title: 'Product not found' };
  const config = await getShopConfig(org.id);
  if (!config.enabled) return { title: 'Online Shop' };

  const product = await getPublicProductBySlug(org.id, slug);
  if (!product) return { title: 'Product not found' };

  const title = product.seoTitle?.trim() || `${product.name}${product.brand ? ` — ${product.brand}` : ''}`;
  const description = product.seoDescription?.trim() || (product.description ? truncate(product.description, 160) : `${product.name} from ${org.name}.`);
  const base = shopSeoBase();
  const cover = product.imageUrls[0] ?? null;

  return {
    title,
    description,
    ...(base ? { alternates: { canonical: `${base}/p/${product.slug}` } } : {}),
    ...(base && cover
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

export default async function ShopProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) {
    return <ComingSoon org={org} prefix={prefix} />;
  }

  const product = await getPublicProductBySlug(org.id, slug);
  if (!product) notFound();

  const categories = await listPublicCategories(org.id);
  // Resolve the product's own category for the breadcrumb. Visibility rules
  // are independent by design: a product can be published while its category
  // is not — then there is no browse link, just the plain name.
  const productCategory = product.categoryId ? categories.find((c) => c.id === product.categoryId) ?? null : null;
  const cartCount = await shopCartCount(org.id);

  // Stage 7 — REVIEWS (admin master switch, OFF by default). Signed-in state
  // feeds the form island; the section renders only when reviews are on.
  const reviewsEnabled = config.reviewsEnabled;
  const customer = reviewsEnabled ? await shopCustomerFromCookies(org.id).catch(() => null) : null;
  const reviews = reviewsEnabled ? await productReviewsForSlug(org.id, slug, { customerId: customer?.id ?? null }).catch(() => null) : null;

  const symbol = org.currencySymbol || 'GH₵';
  const base = shopSeoBase();

  const breadcrumbItems = [
    { name: 'Home', href: `${prefix}/` },
    ...(productCategory?.slug ? [{ name: productCategory.name, href: `${prefix}/c/${productCategory.slug}` }] : []),
    { name: product.name },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={categories} prefix={prefix} cartCount={cartCount} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Breadcrumbs items={breadcrumbItems} />

        <div className="mt-6 grid gap-8 lg:grid-cols-2 lg:gap-12">
          {/* Gallery (client island: thumbnail switcher) */}
          <div className="mx-auto w-full max-w-md lg:max-w-none">
            <ProductGallery images={product.imageUrls} name={product.name} />
          </div>

          {/* Product info */}
          <div className="flex flex-col">
            {product.brand ? (
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">{product.brand}</p>
            ) : null}
            <h1 className="mt-1 text-2xl font-bold leading-tight sm:text-3xl">{product.name}</h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              {productCategory?.slug ? (
                <a href={`${prefix}/c/${productCategory.slug}`} className="font-medium text-emerald-700 hover:text-emerald-800 hover:underline">
                  {productCategory.name}
                </a>
              ) : product.categoryName ? (
                <span>{product.categoryName}</span>
              ) : null}
              {product.unit ? <span aria-hidden="true">·</span> : null}
              {product.unit ? <span>sold per {product.unit}</span> : null}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <p className="text-3xl font-bold text-emerald-700">{formatMoney(product.price, symbol)}</p>
              <StockBadge inStock={product.inStock} />
            </div>

            {/* Stage 3 conversion: add-to-cart (order-intent path). */}
            <div className="mt-5">
              <AddToCartForm slug={product.slug} inStock={product.inStock} />
            </div>

            {product.description ? (
              <div className="prose prose-slate mt-6 max-w-none">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">About this product</h2>
                {product.description.split(/\n+/).filter(Boolean).map((para, i) => (
                  <p key={i} className="text-sm leading-relaxed text-slate-700">{para}</p>
                ))}
              </div>
            ) : null}

            {/* Call to order — the secondary honest path (only with a real phone). */}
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
                  and mention <span className="font-semibold">{product.name}</span> — our team will arrange it for you.
                </p>
              </div>
            ) : null}
          </div>
        </div>

        {/* Stage 7 — customer reviews (moderated; renders only when the admin
            has switched reviews on). Average + count from APPROVED reviews. */}
        {reviewsEnabled && reviews ? (
          <section aria-labelledby="reviews-heading" className="mt-10">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="reviews-heading" className="text-lg font-bold sm:text-xl">Customer reviews</h2>
              {reviews.summary.count > 0 && reviews.summary.average !== null ? (
                <p className="flex items-center gap-1.5 text-sm text-slate-600">
                  <span aria-hidden className="text-amber-400">
                    {'★'.repeat(Math.round(reviews.summary.average))}
                    <span className="text-slate-300">{'★'.repeat(5 - Math.round(reviews.summary.average))}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{reviews.summary.average.toFixed(1)}</span>
                  <span>({reviews.summary.count} review{reviews.summary.count === 1 ? '' : 's'})</span>
                </p>
              ) : (
                <p className="text-sm text-slate-500">No reviews yet — be the first.</p>
              )}
            </div>

            {reviews.summary.items.length > 0 ? (
              <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {reviews.summary.items.map((r) => (
                  <li key={r.id} className="p-4">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span aria-hidden className="text-amber-400 text-sm">
                        {'★'.repeat(r.rating)}<span className="text-slate-300">{'★'.repeat(5 - r.rating)}</span>
                      </span>
                      <span className="text-sm font-semibold text-slate-800">{r.authorName}</span>
                      {r.verifiedPurchase ? (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Verified purchase</span>
                      ) : null}
                      <span className="text-xs text-slate-400">
                        {new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </div>
                    {r.title ? <p className="mt-1.5 text-sm font-bold text-slate-800">{r.title}</p> : null}
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">{r.body}</p>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-5">
              <h3 className="text-sm font-bold text-slate-800">Write a review</h3>
              <div className="mt-3">
                {reviews.hasReviewed ? (
                  <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
                    You have already reviewed this product — thank you!
                  </p>
                ) : (
                  <ReviewForm slug={slug} signedIn={!!customer} loginHref={`${prefix}/login`} />
                )}
              </div>
            </div>
          </section>
        ) : null}
      </main>

      {/* Product + breadcrumb structured data — real fields only. */}
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: product.name,
          ...(product.brand ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
          ...(product.description ? { description: truncate(product.description, 400) } : {}),
          ...(product.imageUrls.length > 0 ? { image: base ? product.imageUrls.map((u) => (u.startsWith('http') ? u : `${base}${u}`)) : product.imageUrls } : {}),
          offers: {
            '@type': 'Offer',
            priceCurrency: org.currency || 'GHS',
            price: (product.price / 100).toFixed(2),
            availability: product.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            ...(base ? { url: `${base}/p/${product.slug}` } : {}),
            ...(org.phone ? { seller: { '@type': 'Organization', name: org.name, telephone: org.phone } } : { seller: { '@type': 'Organization', name: org.name } }),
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
            ...(item.href && base
              ? { item: `${base}${item.href === `${prefix}/` ? '/' : item.href}` }
              : item.href && !base
                ? { item: item.href }
                : {}),
          })),
        }}
      />

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
