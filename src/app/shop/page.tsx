// Repent Enterprise — public online-shop home (e-commerce Stage 2 storefront).
// Developed and Powered by KINGTECH PLC.
//
// Server-rendered straight from the catalog service (the single source of
// truth the public API also serves). Honest states by design:
//   - shop disabled (admin toggle off / pre-launch) → "coming soon" hero;
//   - enabled + nothing published yet → honest empty catalogue;
//   - enabled + published → hero, linked category chips, FEATURED section,
//     full catalogue grid with sort + pagination, all prices server-computed
//     GHS integers, availability as honest BOOLEANs (never stock counts).
// Stage 3–4 add the cart and online ordering; today the storefront's
// conversion path is the org's real phone number (call to order) — honestly
// rendered, never a fake checkout.
import type { Metadata } from 'next';
import {
  getShopConfig,
  listPublicCategories,
  listPublicProducts,
  resolvePublicOrg,
  shopSeoBase,
  type PublicProductSort,
} from '@/lib/ecommerce/catalog';
import { getShopHomeContent } from '@/lib/ecommerce/home-content';
import {
  CatalogueEmpty,
  ClosedShop,
  ComingSoon,
  JsonLd,
  ProductGrid,
  ShopFooter,
  ShopHeader,
  ShopPagination,
  shopCartCount,
  shopPrefix,
} from './_lib';
import { SortSelect } from './client-islands';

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
      description: `Browse our catalogue and order by phone${org.phone ? ` on ${org.phone}` : ''}.`,
      images: [{ url: '/brand/logo-emblem-640.png', width: 640, height: 640 }],
    },
  };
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

  const [categories, featured, products, home] = await Promise.all([
    listPublicCategories(org.id),
    listPublicProducts(org.id, { page: 1, pageSize: 8, featured: true, sort: 'featured' }),
    listPublicProducts(org.id, { page, pageSize: PAGE_SIZE, sort }),
    getShopHomeContent(org.id),
  ]);

  const cartCount = await shopCartCount(org.id);
  const symbol = org.currencySymbol || 'GH₵';
  const base = shopSeoBase();

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={categories} prefix={prefix} cartCount={cartCount} />

      {/* Stage 7 — the owner's announcement strip (admin-managed homepage
          content); renders ONLY when the owner actually wrote one. */}
      {home.announcement ? (
        <p role="note" className="bg-emerald-600 px-4 py-2 text-center text-xs font-semibold text-white sm:text-sm">
          {home.announcement}
        </p>
      ) : null}

      {/* Hero — real org identity only. Stage 7: the headline + copy are the
          owner's managed homepage content with an honest fallback to the
          built-in default when a field is empty. */}
      <section className="bg-gradient-to-br from-[#0F1D3A] via-[#12305e] to-[#0F1D3A] text-white">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-6 px-4 py-12 text-center sm:py-16">
          { }
          <img
            src="/brand/logo-full-640.png"
            alt={`${org.name} logo`}
            width={200}
            height={80}
            className="h-16 w-auto"
          />
          <div>
            <h1 className="text-2xl font-bold leading-tight sm:text-4xl">{home.heroTitle ?? 'Everything you love about our shops — online.'}</h1>
            {home.heroText ? (
              <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-200 sm:text-base">{home.heroText}</p>
            ) : (
              <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-200 sm:text-base">
                Browse our catalogue and check prices and availability
                {org.phone ? (
                  <>
                    , then order by phone on{' '}
                    <a href={`tel:${org.phone}`} className="font-semibold text-emerald-300 underline decoration-emerald-400 underline-offset-4 hover:text-emerald-200">
                      {org.phone}
                    </a>
                  </>
                ) : (
                  '. '
                )}
                Fast, friendly service from {org.name}.
              </p>
            )}
          </div>
          {org.address ? (
            <p className="rounded-full bg-white/10 px-4 py-1.5 text-xs text-slate-200 ring-1 ring-white/15">{org.address}</p>
          ) : null}
        </div>
      </section>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        {featured.items.length > 0 && (
          <section aria-labelledby="featured-heading" className="mb-10">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h2 id="featured-heading" className="text-lg font-bold sm:text-xl">{home.featuredTitle ?? 'Featured'}</h2>
                <p className="text-xs text-slate-500">Hand-picked by our team.</p>
              </div>
            </div>
            <div className="mt-4">
              <ProductGrid products={featured.items} prefix={prefix} currencySymbol={symbol} />
            </div>
          </section>
        )}

        <section aria-labelledby="catalogue-heading">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="catalogue-heading" className="text-lg font-bold sm:text-xl">Our Products</h2>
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
        </section>
      </main>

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

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
