// Repent Enterprise — public online-shop home (e-commerce Stage 1 skeleton).
// Developed and Powered by KINGTECH PLC.
//
// Server-rendered straight from the catalog service (the same single source
// of truth the public API serves). Honest states by design:
//   - shop disabled (admin toggle off / pre-launch) → "coming soon" hero;
//   - enabled + nothing published yet → honest empty catalogue;
//   - enabled + published products → category chips + catalogue grid with
//     server-computed GHS prices and availability BOOLEANs (never stock
//     counts, costs or supplier data).
// The full storefront (PDP, search, cart, checkout) is Stage 2–4 work; this
// page proves the foundation end-to-end and gives shoppers the real shop
// identity while the catalogue is being curated.
//
// force-dynamic: this page reads live business data — it must never be
// statically prerendered at build time.
import { formatMoney } from '@/lib/money';
import {
  getShopConfig,
  listPublicCategories,
  listPublicProducts,
  resolvePublicOrg,
} from '@/lib/ecommerce/catalog';

export const dynamic = 'force-dynamic';

export default async function ShopHomePage() {
  const org = await resolvePublicOrg();

  // No organisation at all (never the case in production): honest closed shop.
  if (!org) {
    return <ClosedShop />;
  }

  const config = await getShopConfig(org.id);
  if (!config.enabled) {
    return <ComingSoon orgName={org.name} phone={org.phone} />;
  }

  const [categories, products] = await Promise.all([
    listPublicCategories(org.id),
    listPublicProducts(org.id, { page: 1, pageSize: 24, sort: 'featured' }),
  ]);

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Brand header */}
      <header className="sticky top-0 z-10 bg-[#0F1D3A] text-white">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-lg font-bold leading-tight sm:text-xl">{org.name}</p>
            <p className="text-xs font-medium uppercase tracking-widest text-emerald-400">Online Shop</p>
          </div>
          {org.phone ? (
            <p className="text-xs text-slate-300 sm:text-sm">
              Call to order: <span className="font-semibold text-white">{org.phone}</span>
            </p>
          ) : null}
        </div>
      </header>

      {/* Category chips (published categories only) */}
      {categories.length > 0 && (
        <nav aria-label="Product categories" className="border-b border-slate-200 bg-slate-50">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap gap-2 px-4 py-3">
            {categories.map((c) => (
              <span
                key={c.id}
                className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700"
              >
                {c.name}
              </span>
            ))}
          </div>
        </nav>
      )}

      {/* Catalogue */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <h1 className="text-xl font-bold sm:text-2xl">Our Products</h1>
        <p className="mt-1 text-sm text-slate-600">
          Browse what we have in store. Full product pages, search and online ordering arrive with the
          shop&apos;s next stage.
        </p>

        {products.items.length === 0 ? (
          <div className="mt-10 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="font-semibold text-slate-700">No products published yet</p>
            <p className="mt-1 text-sm text-slate-500">
              Our team is curating the catalogue — items will appear here as they are published.
            </p>
          </div>
        ) : (
          <ul className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4" aria-label="Published products">
            {products.items.map((p) => (
              <li
                key={p.slug}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
              >
                <div className="aspect-square w-full bg-slate-100">
                  {p.imageUrl ? (
                    <img
                      src={p.imageUrl}
                      alt={`${p.name}${p.brand ? ` by ${p.brand}` : ''}`}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-3xl font-bold text-slate-300" aria-hidden="true">
                      {p.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-1 p-3">
                  {p.brand ? <p className="text-[11px] uppercase tracking-wide text-slate-400">{p.brand}</p> : null}
                  <p className="text-sm font-semibold leading-snug">{p.name}</p>
                  {p.categoryName ? <p className="text-[11px] text-slate-500">{p.categoryName}</p> : null}
                  <div className="mt-auto flex items-center justify-between pt-2">
                    <p className="text-sm font-bold text-emerald-700">{formatMoney(p.price, org.currencySymbol || 'GH₵')}</p>
                    <span
                      className={
                        p.inStock
                          ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700'
                          : 'rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600'
                      }
                    >
                      {p.inStock ? 'In stock' : 'Out of stock'}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>

      <ShopFooter orgName={org.name} phone={org.phone} address={org.address} />
    </div>
  );
}

function ComingSoon({ orgName, phone }: { orgName: string; phone: string | null }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-[#0F1D3A] text-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-4">
          <p className="text-lg font-bold sm:text-xl">{orgName}</p>
          <p className="text-xs font-medium uppercase tracking-widest text-emerald-400">Online Shop</p>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-4 py-20 text-center">
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-10 shadow-sm">
          <h1 className="text-2xl font-bold sm:text-3xl">Our online shop is coming soon</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
            We are preparing our online catalogue. Please check back shortly — our physical shops are open
            and serving you every day.
            {phone ? (
              <>
                {' '}
                Need something now? Call us on <span className="font-semibold text-[#0F1D3A]">{phone}</span>.
              </>
            ) : null}
          </p>
        </div>
      </main>
      <ShopFooter orgName={orgName} phone={phone} address={null} />
    </div>
  );
}

function ClosedShop() {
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

function ShopFooter({ orgName, phone, address }: { orgName: string; phone: string | null; address: string | null }) {
  return (
    <footer className="mt-auto bg-[#0F1D3A] text-slate-300">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 text-sm">
        <p className="font-bold text-white">{orgName}</p>
        {address ? <p className="mt-1 text-xs">{address}</p> : null}
        {phone ? <p className="mt-1 text-xs">Tel: {phone}</p> : null}
        <p className="mt-4 border-t border-white/10 pt-4 text-xs">
          Developed and Powered by <span className="font-semibold text-white">KINGTECH PLC</span>
        </p>
      </div>
    </footer>
  );
}
