// Repent Enterprise — storefront cart page (e-commerce Stage 3).
// Developed and Powered by KINGSTECH PLC.
//
// Server-rendered straight from the cookie-scoped cart (httpOnly token →
// server-side re-join against the live published catalog; the browser never
// sent a single price). Honest states by design:
//   - no cookie / empty cart → honest empty state;
//   - lines whose product went unpublished/out of stock since being added are
//     shown struck-through "no longer available" and are excluded from the
//     total (they also block order placement until removed);
//   - the total is the server-computed integer-pesewas sum of purchasable
//     lines, rendered in GHS.
// Always noindex — a personal, transitory page (never a search landing page).
// Stage 6: the summary's Delivery line is zone-aware — with active zones it
// names the lowest rate honestly ("From GH₵ X by area" / free) instead of
// the pre-zone "Quoted on confirmation"; with no zones that original honest
// contract stays.
import type { Metadata } from 'next';
import Link from 'next/link';
import { db } from '@/lib/db';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { cartTokenFromCookies, getCartByToken } from '@/lib/ecommerce/cart';
import { formatMoney } from '@/lib/money';
import {
  Breadcrumbs, CatalogueEmpty, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix,
} from '../_lib';
import { CartLineForms } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your cart',
  robots: { index: false, follow: true },
};

export default async function ShopCartPage() {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) {
    return <ComingSoon org={org} prefix={prefix} />;
  }

  const token = await cartTokenFromCookies();
  const cart = await getCartByToken(org.id, token);
  const symbol = org.currencySymbol || 'GH₵';

  // Stage 6: lowest active delivery fee (0 = a free zone exists) — honest
  // "from" pricing on the summary; null when no zones are configured.
  const zoneFees = await db.deliveryZone
    .findMany({ where: { orgId: org.id, active: true }, select: { fee: true } })
    .catch(() => [] as { fee: number }[]);
  const minZoneFee = zoneFees.length > 0 ? Math.min(...zoneFees.map((z) => z.fee)) : null;
  const deliveryLabel =
    minZoneFee === null ? 'Quoted on confirmation' : minZoneFee === 0 ? 'Free delivery available' : `From ${formatMoney(minZoneFee, symbol)} by area`;

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={cart.itemCount} />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Your cart' }]} />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Your cart</h1>

        {cart.lines.length === 0 ? (
          <CatalogueEmpty
            title="Your cart is empty"
            description="Browse our catalogue and add something you like — items added here are kept for you on this device."
          />
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[1fr_20rem]">
            {/* Lines */}
            {/* Task 56 — min-w-0 on the grid items: without it the item's
                auto min-width holds the track open at the (nowrap) full
                text width of the truncate name — caught live at 390px with a
                bundle line (the implicit auto track sized to max-content). */}
            <section aria-label="Cart items" className="min-w-0 space-y-4">
              {cart.lines.map((line) => (
                <article
                  key={line.slug || line.name}
                  className={`flex gap-4 rounded-xl border p-3 sm:p-4 ${
                    line.available ? 'border-slate-200 bg-white shadow-sm' : 'border-rose-200 bg-rose-50/50'
                  }`}
                >
                  <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg bg-slate-100">
                    {line.imageUrl ? (
                      <img src={line.imageUrl} alt={line.name} className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-slate-200 text-2xl font-bold text-slate-400">
                        {line.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#0F1D3A]">
                          {line.available && line.slug ? (
                            <Link
                              href={
                                line.kind === 'bundle'
                                  ? `${prefix}/b/${line.slug.replace(/^bundle:/, '')}`
                                  : `${prefix}/p/${line.slug}`
                              }
                              className="hover:text-emerald-800 hover:underline underline-offset-2"
                            >
                              {line.kind === 'bundle' ? (
                                <span className="mr-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-amber-800">Bundle</span>
                              ) : null}
                              {line.name}
                            </Link>
                          ) : (
                            <span className={line.available ? '' : 'line-through decoration-rose-400'}>
                              {line.kind === 'bundle' ? (
                                <span className="mr-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-amber-800">Bundle</span>
                              ) : null}
                              {line.name}
                            </span>
                          )}
                        </p>
                        {line.brand ? <p className="text-xs text-slate-500">{line.brand}</p> : null}
                        <p className="text-xs text-slate-500">
                          {formatMoney(line.unitPrice, symbol)} per {line.unit || 'unit'}
                        </p>
                        {/* Task 57 — live promotion chip: the server-computed
                            saving on this line, or the honest "add N more"
                            hint when the promo's minQty is not yet met. */}
                        {line.available && line.promoDiscount != null && line.promoDiscount > 0 && line.promoName ? (
                          <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                            🏷️ {line.promoName} — saves {formatMoney(line.promoDiscount, symbol)}
                          </p>
                        ) : line.available && line.promoName && line.promoMinQty ? (
                          <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-gold-50 px-2.5 py-1 text-[11px] font-semibold text-gold-800 ring-1 ring-gold-200">
                            🏷️ Add {line.promoMinQty - line.quantity} more for {line.promoName}
                          </p>
                        ) : null}
                      </div>
                      {line.available ? (
                        <p className="whitespace-nowrap text-sm font-bold tabular-nums text-emerald-700">
                          {formatMoney(line.lineTotal, symbol)}
                        </p>
                      ) : null}
                    </div>
                    {line.available ? (
                      <div className="mt-1">
                        <CartLineForms slug={line.slug} quantity={line.quantity} />
                      </div>
                    ) : (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <p className="text-xs font-medium text-rose-700">
                          No longer available — remove it to place your order.
                        </p>
                        <CartLineForms slug={line.slug} quantity={0} />
                      </div>
                    )}
                  </div>
                </article>
              ))}

              <form method="post" action="/api/public/shop/cart" className="pt-1">
                <input type="hidden" name="action" value="clear" />
                <button
                  type="submit"
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-rose-600"
                >
                  Clear cart
                </button>
              </form>
            </section>

            {/* Summary */}
            <aside aria-label="Order summary" className="min-w-0 lg:sticky lg:top-28 lg:self-start">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Summary</h2>
                <dl className="mt-3 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <dt className="text-slate-600">
                      Items{cart.itemCount > 0 ? ` (${cart.itemCount})` : ''}
                    </dt>
                    <dd className="font-semibold tabular-nums text-[#0F1D3A]">{formatMoney(cart.itemsTotal, symbol)}</dd>
                  </div>
                  {/* Task 57 — live storewide-promotion savings (server-computed;
                      placement re-validates and snapshots them on the order). */}
                  {cart.promotions.map((p) => (
                    <div key={p.name} className="flex items-center justify-between">
                      <dt className="min-w-0 truncate text-emerald-700">🏷️ {p.name}</dt>
                      <dd className="font-semibold tabular-nums text-emerald-700">−{formatMoney(p.discount, symbol)}</dd>
                    </div>
                  ))}
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <dt>Delivery</dt>
                    <dd className="font-medium">{deliveryLabel}</dd>
                  </div>
                </dl>
                {cart.promotionDiscount > 0 ? (
                  <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">
                    You save {formatMoney(cart.promotionDiscount, symbol)} in promotions at checkout — applied automatically.
                  </p>
                ) : null}
                {cart.unavailableCount > 0 ? (
                  <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {cart.unavailableCount} item{cart.unavailableCount === 1 ? '' : 's'} in your cart cannot be ordered
                    right now — remove {cart.unavailableCount === 1 ? 'it' : 'them'} to continue.
                  </p>
                ) : null}
                {cart.itemCount > 0 && cart.unavailableCount === 0 ? (
                  <Link
                    href={`${prefix}/checkout`}
                    className="mt-4 block rounded-lg bg-emerald-600 px-4 py-3 text-center text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                  >
                    Place order →
                  </Link>
                ) : (
                  <p className="mt-4 rounded-lg bg-slate-200/60 px-4 py-3 text-center text-xs font-semibold text-slate-500">
                    Add available items to place an order.
                  </p>
                )}
                <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-500">
                  Placing your order reserves your items while our team calls you to confirm. Pay on pickup or on
                  delivery — or online with card or Mobile Money at checkout when available.
                </p>
              </div>
            </aside>
          </div>
        )}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
