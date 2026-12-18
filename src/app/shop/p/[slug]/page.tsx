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
