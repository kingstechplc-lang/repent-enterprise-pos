// Repent Enterprise — storefront search results (e-commerce Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
// /shop/search?q=… — server-rendered search over PUBLISHED products only
// (name/brand contains, case-insensitive — the same contract as the public
// API). Search result pages are deliberately noindex (standard practice;
// robots.ts also excludes them) so search engines index the catalogue, not
// infinite query permutations.
import type { Metadata } from 'next';
import {
  getShopConfig,
  listPublicCategories,
  listPublicProducts,
  resolvePublicOrg,
  type PublicProductSort,
} from '@/lib/ecommerce/catalog';
import {
  CatalogueEmpty,
  ClosedShop,
  ComingSoon,
  ProductGrid,
  ShopFooter,
  ShopHeader,
  ShopPagination,
  shopCartCount,
  shopPrefix,
} from '../_lib';
import { SortSelect } from '../client-islands';

export const dynamic = 'force-dynamic';

const SORTS: PublicProductSort[] = ['featured', 'name', 'price-asc', 'price-desc'];
const PAGE_SIZE = 24;

export const metadata: Metadata = {
  title: 'Search',
  robots: { index: false, follow: true }, // search pages are never indexed
};

export default async function ShopSearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) {
    return <ComingSoon org={org} prefix={prefix} />;
  }

  const q = typeof sp.q === 'string' ? sp.q.trim().slice(0, 120) : '';
  const rawSort = typeof sp.sort === 'string' ? sp.sort : 'featured';
  const sort = (SORTS.includes(rawSort as PublicProductSort) ? rawSort : 'featured') as PublicProductSort;
  const page = Math.max(1, Math.min(1000, parseInt(typeof sp.page === 'string' ? sp.page : '1', 10) || 1));

  const [categories, products] = await Promise.all([
    listPublicCategories(org.id),
    q ? listPublicProducts(org.id, { page, pageSize: PAGE_SIZE, q, sort }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: PAGE_SIZE }),
  ]);

  const symbol = org.currencySymbol || 'GH₵';

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={categories} prefix={prefix} cartCount={await shopCartCount(org.id)} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        {!q ? (
          <div className="mx-auto max-w-xl py-12 text-center">
            <h1 className="text-xl font-bold sm:text-2xl">Search our shop</h1>
            <p className="mt-2 text-sm text-slate-600">
              Type what you are looking for in the search box above — we match product names and brands.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold sm:text-2xl">
                  Results for <span className="text-emerald-700">“{q}”</span>
                </h1>
                <p className="text-xs text-slate-500">
                  {products.total === 0
                    ? 'No matches.'
                    : `${products.total} match${products.total === 1 ? '' : 'es'}`}
                </p>
              </div>
              {products.items.length > 0 && (
                <SortSelect value={sort} action={`${prefix}/search`} hidden={{ q }} />
              )}
            </div>

            <div className="mt-6">
              {products.items.length === 0 ? (
                <CatalogueEmpty
                  title="Nothing matched your search"
                  description="Try a shorter or different word — or call us and our team will find it for you."
                />
              ) : (
                <>
                  <ProductGrid products={products.items} prefix={prefix} currencySymbol={symbol} />
                  <ShopPagination
                    prefix={`${prefix}/search`}
                    page={products.page}
                    total={products.total}
                    pageSize={products.pageSize}
                    params={{ q, sort }}
                  />
                </>
              )}
            </div>
          </>
        )}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
