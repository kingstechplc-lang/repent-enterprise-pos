// Repent Enterprise — public storefront shared server components (Stage 2).
// Developed and Powered by KINGTECH PLC.
//
// Everything here is a SERVER component (no 'use client') so the storefront
// ships almost zero JS: the header, chips, product grid, pagination, sort
// forms and JSON-LD all render on the server straight from the catalog
// service. The only client islands live in shop/client-islands.tsx.
//
// Honest behaviours:
//   - Every surface keeps the sticky KINGTECH credit footer (min-h-dvh flex
//     column; footer mt-auto — sticky on short pages, pushed on long ones).
//   - Availability is a BOOLEAN badge only; money is the server-computed
//     integer-pesewas price rendered with formatMoney.
//   - Links auto-adapt their prefix: on the configured SHOP_HOST they are
//     clean (/p/x, /c/x — the middleware rewrites into /shop/*); anywhere
//     else (POS host, previews) they carry the /shop segment.
import { formatMoney } from '@/lib/money';
import { headers } from 'next/headers';
import Link from 'next/link';
import { shopHost } from '@/lib/ecommerce/catalog';
import { cartTokenFromCookies, getCartByToken } from '@/lib/ecommerce/cart';
import { shopCustomerFromCookies } from '@/lib/ecommerce/customers';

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
  description: string | null;
  imageUrl: string | null;
  imageUrls: string[];
  featured: boolean;
  categoryName: string | null;
  categoryId: string | null;
  inStock: boolean;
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
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0F1D3A] text-white shadow-sm">
      <div className="mx-auto w-full max-w-6xl px-4">
        <div className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href={`${prefix}/`} className="group flex items-center gap-3 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300">
            { }
            <img
              src="/brand/logo-emblem-192.png"
              alt=""
              width={36}
              height={36}
              className="h-9 w-9 rounded-md bg-white/95 object-contain p-0.5"
            />
            <span>
              <span className="block text-base font-bold leading-tight sm:text-lg">{org.name}</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-emerald-400">
                Online Shop
              </span>
            </span>
          </Link>

          <div className="flex w-full items-center gap-2 sm:w-auto">
            {/* Search — plain GET form: works with or without JavaScript. */}
            <form
                           action={`${prefix}/search`}
              method="get"
              role="search"
              className="flex w-full max-w-sm items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/15 focus-within:ring-emerald-300 sm:w-64"
            >
              <label htmlFor="shop-search" className="sr-only">
                Search products
              </label>
              <input
                id="shop-search"
                name="q"
                type="search"
                placeholder="Search products…"
                autoComplete="off"
                className="w-full bg-transparent text-sm text-white placeholder:text-slate-300/80 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Search"
                className="rounded-full p-1.5 text-slate-200 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="h-4 w-4">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" strokeLinecap="round" />
                </svg>
              </button>
            </form>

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

            {/* Cart — Stage 3. A plain link (works JS-off); the count is
                server-rendered from the httpOnly cookie cart. */}
            <Link
              href={`${prefix}/cart`}
              className="relative flex flex-shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium text-white ring-1 ring-white/15 transition hover:bg-emerald-400 hover:text-[#0F1D3A] hover:ring-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              aria-label={cartCount && cartCount > 0 ? `Cart — ${cartCount} item${cartCount === 1 ? '' : 's'}` : 'View cart'}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                <path d="M3 4h2l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h7.9a1.5 1.5 0 0 0 1.5-1.2L20.5 8H6" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="9.5" cy="19.5" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="16.5" cy="19.5" r="1.4" fill="currentColor" stroke="none" />
              </svg>
              <span className="hidden sm:inline">Cart</span>
              {cartCount && cartCount > 0 ? (
                <span className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-emerald-400 px-1 text-center text-[10px] font-bold leading-[18px] text-[#0F1D3A]">
                  {cartCount > 99 ? '99+' : cartCount}
                </span>
              ) : null}
            </Link>
          </div>
        </div>

        {/* Category chips — published categories only; linked when a slug exists. */}
        {categories.length > 0 && (
          <nav aria-label="Product categories" className="-mx-1 flex flex-wrap items-center gap-1 overflow-x-auto pb-2.5">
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

export function ShopFooter({ org, prefix }: { org: PublicOrgBranding; prefix: string }) {
  return (
    <footer className="mt-auto bg-[#0F1D3A] text-slate-300">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 text-sm">
        <p className="font-bold text-white">{org.name}</p>
        {org.address ? <p className="mt-1 text-xs leading-relaxed">{org.address}</p> : null}
        {org.phone ? (
          <p className="mt-1 text-xs">
            Tel: <a href={`tel:${org.phone}`} className="font-semibold text-emerald-300 hover:text-emerald-200">{org.phone}</a>
          </p>
        ) : null}
        {org.email ? <p className="mt-1 text-xs">{org.email}</p> : null}
        <nav aria-label="Shop footer" className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <Link href={`${prefix}/`} className="transition hover:text-white">Home</Link>
          <Link href={`${prefix}/search`} className="transition hover:text-white">Search</Link>
          <Link href={`${prefix}/account`} className="transition hover:text-white">Your account</Link>
          <Link href={`${prefix}/cart`} className="transition hover:text-white">Cart</Link>
          <Link href={`${prefix}/privacy`} className="transition hover:text-white">Privacy notice</Link>
        </nav>
        <p className="mt-4 border-t border-white/10 pt-4 text-xs">
          Developed and Powered by <span className="font-semibold text-white">KINGTECH PLC</span>
        </p>
      </div>
      {/* iOS safe area: in installed-PWA contexts the home indicator never overlaps the credit. */}
      <div aria-hidden="true" className="h-[env(safe-area-inset-bottom)] bg-[#0F1D3A]" />
    </footer>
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
        Developed and Powered by KINGTECH PLC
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

export function ProductCard({ product, prefix, currencySymbol }: { product: ShopProduct; prefix: string; currencySymbol: string }) {
  return (
    <li>
      <Link
        href={`${prefix}/p/${product.slug}`}
        className="group flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:border-emerald-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
      >
        <div className="aspect-square w-full overflow-hidden bg-slate-100">
          <ProductImage product={product} className="transition duration-300 group-hover:scale-[1.03]" />
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          {product.brand ? (
            <p className="text-[11px] uppercase tracking-wide text-slate-400">{product.brand}</p>
          ) : null}
          <p className="text-sm font-semibold leading-snug text-[#0F1D3A] group-hover:text-emerald-800">{product.name}</p>
          {product.categoryName ? <p className="text-[11px] text-slate-500">{product.categoryName}</p> : null}
          <div className="mt-auto flex items-center justify-between gap-2 pt-2">
            <p className="text-sm font-bold text-emerald-700">{formatMoney(product.price, currencySymbol || 'GH₵')}</p>
            <StockBadge inStock={product.inStock} />
          </div>
        </div>
      </Link>
    </li>
  );
}

export function ProductGrid({ products, prefix, currencySymbol }: { products: ShopProduct[]; prefix: string; currencySymbol: string }) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4" aria-label="Products">
      {products.map((p) => (
        <ProductCard key={p.slug} product={p} prefix={prefix} currencySymbol={currencySymbol} />
      ))}
    </ul>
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
