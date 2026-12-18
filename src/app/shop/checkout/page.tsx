// Repent Enterprise — storefront checkout page (e-commerce Stage 3).
// Developed and Powered by KINGTECH PLC.
//
// The honest Stage 3 conversion: order-INTENT placement, not online payment.
// The customer confirms contact details + fulfilment (pickup or delivery);
// staff call to confirm, prepare and hand over (and Stage 4–5 bring online
// payment). Server-rendered summary from the cookie cart; the form island is
// a plain urlencoded POST (JS-off → 303 PRG; JS-on → fetch + inline errors).
// Validation is server-authoritative (name/phone/address rules, unavailable
// lines block placement). Always noindex.
import type { Metadata } from 'next';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { cartTokenFromCookies, getCartByToken } from '@/lib/ecommerce/cart';
import { formatMoney } from '@/lib/money';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { PlaceOrderForm } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Place your order',
  robots: { index: false, follow: true },
};

export default async function ShopCheckoutPage({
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
  const formError = typeof sp.err === 'string' && sp.err.trim() !== '' ? sp.err.trim().slice(0, 300) : null;

  const token = await cartTokenFromCookies();
  const cart = await getCartByToken(org.id, token);
  const symbol = org.currencySymbol || 'GH₵';
  const purchasable = cart.lines.filter((l) => l.available);

  const blocked = cart.itemCount === 0 || purchasable.length === 0;

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={cart.itemCount} />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Breadcrumbs
          items={[
            { name: 'Home', href: `${prefix}/` },
            { name: 'Your cart', href: `${prefix}/cart` },
            { name: 'Place your order' },
          ]}
        />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Place your order</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          Tell us how to reach you — our team calls to confirm your order, arrange pickup or delivery, and take
          payment. Nothing is charged online at this step.
        </p>

        {formError ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {formError}
          </p>
        ) : null}

        {blocked ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="font-semibold text-slate-700">
              {cart.lines.length === 0 ? 'Your cart is empty' : 'The items in your cart are not available right now'}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {cart.lines.length === 0
                ? 'Add something from the catalogue first, then place your order here.'
                : 'Remove unavailable items from your cart to continue.'}
            </p>
            <a
              href={cart.lines.length === 0 ? `${prefix}/` : `${prefix}/cart`}
              className="mt-4 inline-block rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
            >
              {cart.lines.length === 0 ? 'Browse products' : 'Back to cart'}
            </a>
          </div>
        ) : (
          <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_22rem]">
            <section aria-label="Your details">
              <PlaceOrderForm
                prefix={prefix}
                symbol={symbol}
                itemsTotalLabel={formatMoney(cart.itemsTotal, symbol)}
              />
            </section>

            <aside aria-label="Order summary" className="lg:sticky lg:top-28 lg:self-start">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Your order</h2>
                <ul className="mt-3 space-y-3 text-sm">
                  {cart.lines.map((line) => (
                    <li key={line.slug || line.name} className="flex items-start justify-between gap-2">
                      <span className={line.available ? 'min-w-0 text-slate-700' : 'min-w-0 text-slate-400 line-through'}>
                        <span className="block truncate font-medium">{line.name}</span>
                        <span className="block text-xs text-slate-500">
                          {line.available ? `× ${line.quantity}` : 'unavailable'}
                        </span>
                      </span>
                      <span className={`whitespace-nowrap tabular-nums ${line.available ? 'font-semibold text-[#0F1D3A]' : 'text-slate-400'}`}>
                        {line.available ? formatMoney(line.lineTotal, symbol) : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3 text-sm font-bold">
                  <span>Items total</span>
                  <span className="tabular-nums text-emerald-700">{formatMoney(cart.itemsTotal, symbol)}</span>
                </div>
                {cart.unavailableCount > 0 ? (
                  <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {cart.unavailableCount} unavailable item{cart.unavailableCount === 1 ? '' : 's'} will not be
                    ordered — remove {cart.unavailableCount === 1 ? 'it' : 'them'} in your cart to clean up.
                  </p>
                ) : null}
                <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                  Prices are confirmed at placement; if anything changes before confirmation our team will tell you on
                  the call.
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
