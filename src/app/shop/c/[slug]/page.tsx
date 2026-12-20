// Repent Enterprise — storefront category browse page (e-commerce Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
// /shop/c/{slug} on the POS host (clean /c/{slug} on the shop domain — the
// middleware rewrites). Resolves ONLY published, active, slug-bearing
// categories; anything else is an honest 404 (no existence oracle). Shows
// the category's published products across its subtree with sort + pagination.
// BreadcrumbList structured data mirrors the visible breadcrumb.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  getPublicCategoryBySlug,
  getShopConfig,
  listPublicCategories,
  listPublicProducts,
  resolvePublicOrg,
  shopSeoBase,
  type PublicProductSort,
} from '@/lib/ecommerce/catalog';
import {
  Breadcrumbs,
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
} from '../../_lib';
import { SortSelect } from '../../client-islands';

export const dynamic = 'force-dynamic';

const SORTS: PublicProductSort[] = ['featured', 'name', 'price-asc', 'price-desc'];
const PAGE_SIZE = 24;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const org = await resolvePublicOrg();
  if (!org) return { title: 'Category not found' };
  const config = await getShopConfig(org.id);
  if (!config.enabled) return { title: 'Online Shop' };
  const category = await getPublicCategoryBySlug(org.id, slug);
  if (!category) return { title: 'Category not found' };
  const base = shopSeoBase();
  return {
    title: category.name,
    description: `Browse ${category.name} products online from ${org.name}.`,
    ...(base ? { alternates: { canonical: `${base}/c/${category.slug}` } } : {}),
  };
}

export default async function ShopCategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) {
    return <ComingSoon org={org} prefix={prefix} />;
  }

  const category = await getPublicCategoryBySlug(org.id, slug);
  if (!category) notFound();

  const rawSort = typeof sp.sort === 'string' ? sp.sort : 'featured';
  const sort = (SORTS.includes(rawSort as PublicProductSort) ? rawSort : 'featured') as PublicProductSort;
  const page = Math.max(1, Math.min(1000, parseInt(typeof sp.page === 'string' ? sp.page : '1', 10) || 1));

  const [categories, products] = await Promise.all([
    listPublicCategories(org.id),
    listPublicProducts(org.id, { page, pageSize: PAGE_SIZE, categoryId: category.id, sort }),
  ]);

  const symbol = org.currencySymbol || 'GH₵';
  const base = shopSeoBase();

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={categories} prefix={prefix} activeCategoryId={category.id} cartCount={await shopCartCount(org.id)} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Breadcrumbs
          items={[
            { name: 'Home', href: `${prefix}/` },
            { name: category.name },
          ]}
        />
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold sm:text-2xl">{category.name}</h1>
            <p className="text-xs text-slate-500">
              {products.total === 0 ? 'Nothing here yet.' : `${products.total} product${products.total === 1 ? '' : 's'}`}
            </p>
          </div>
          {products.items.length > 0 && (
            <SortSelect
              value={sort}
              action={`${prefix}/c/${category.slug}`}
              hidden={page > 1 ? { page: String(page) } : {}}
            />
          )}
        </div>

        <div className="mt-6">
          {products.items.length === 0 ? (
            <CatalogueEmpty
              title="Nothing published in this category yet"
              description="Our team is adding items — check back soon, or call us to ask what we have in store."
            />
          ) : (
            <>
              <ProductGrid products={products.items} prefix={prefix} currencySymbol={symbol} />
              <ShopPagination
                prefix={`${prefix}/c/${category.slug}`}
                page={products.page}
                total={products.total}
                pageSize={products.pageSize}
                params={{ sort }}
              />
            </>
          )}
        </div>
      </main>

      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', ...(base ? { item: `${base}/` } : {}) },
            { '@type': 'ListItem', position: 2, name: category.name, ...(base ? { item: `${base}/c/${category.slug}` } : {}) },
          ],
        }}
      />

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
