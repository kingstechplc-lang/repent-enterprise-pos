// Repent Enterprise — storefront checkout page (e-commerce Stages 3–5).
// Developed and Powered by KINGSTECH PLC.
//
// The Stage 4 conversion: server-priced + RESERVED placement with the honest
// COD contract (pay on pickup / cash on delivery). Stage 5 adds ONLINE
// PAYMENT — Task 47 makes the payment choice ALWAYS visible: when the
// Paystack gateway is configured both options are live; when it is not,
// the online card renders honestly DISABLED with a "being set up" note
// (the placement API 503 stays the real gate — the card is never a dead
// click).
// Task 74: PUBLIC shop surfaces now load the Dashboard-stored gateway
// credentials (Integrations hub) BEFORE testing paystackConfigured() — before,
// a dashboard-configured gateway flipped the flag only on lambdas that had
// happened to serve authenticated traffic (which patches process.env via the
// route() wrapper), so a cold instance honestly-but-wrongly disabled online
// payment at checkout.
// The customer confirms contact details + fulfilment (pickup at a
// chosen branch, or delivery to a typed or saved address); placing RESERVES
// real stock for SHOP_RESERVATION_HOURS. Signed-in customers get prefilled
// details + saved addresses + the order in their history; guests check out
// exactly as before. Server-rendered summary from the cookie cart; the form
// island is a plain urlencoded POST (JS-off → 303 PRG; JS-on → fetch +
// inline errors). Validation is server-authoritative. Always noindex.
// Stage 6: active DELIVERY ZONES load here (server-side) and render as radio
// cards in the form — the fee preview is convenience; the server re-validates
// the zone and snapshots its rate at placement. With no zones, checkout keeps
// the honest pre-Stage-6 "fee quoted on the call" contract.
import type { Metadata } from 'next';
import { db } from '@/lib/db';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { cartTokenFromCookies, getCartByToken } from '@/lib/ecommerce/cart';
import { listShopCustomerAddresses, shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import { reservationTtlHours } from '@/lib/ecommerce/orders';
import { paystackConfigured } from '@/lib/paystack';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';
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

  // Stage 4: session prefill + pickup branches + saved addresses.
  // Stage 6: active delivery zones (name/areas/fee/ETA) for the checkout
  // cards — ordered by the admin's sort order, then name.
  const customer = await shopCustomerFromCookies(org.id).catch(() => null);
  const [branches, addresses, zones] = await Promise.all([
    db.branch.findMany({
      where: { orgId: org.id, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
    customer ? listShopCustomerAddresses(org.id, customer.id).catch(() => []) : Promise.resolve([]),
    db.deliveryZone.findMany({
      where: { orgId: org.id, active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, areas: true, fee: true, etaText: true },
    }),
  ]);

  const symbol = org.currencySymbol || 'GH₵';
  const purchasable = cart.lines.filter((l) => l.available);
  const blocked = cart.itemCount === 0 || purchasable.length === 0;
  // Honest flag: the payment choice is always visible; online is selectable
  // only when the gateway is configured (the card disables itself otherwise).
  // Task 74: this PUBLIC server-rendered page runs OUTSIDE the authenticated
  // route() wrapper, so dashboard-saved gateway credentials are not visible to
  // paystackConfigured() until the merged view is loaded here (cached per TTL
  // window; degrades to env-only on DB failure).
  await ensureIntegrationCredentials(org.id);
  const onlinePayments = paystackConfigured();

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
          Tell us how to reach you — our team calls to confirm your order and arrange pickup or delivery. Placing your
          order <span className="font-semibold">reserves your items</span> for {reservationTtlHours()} hours
          {onlinePayments
            ? ' — pay online now with card or Mobile Money, or settle when you collect or on delivery.'
            : ' and you pay when you collect or on delivery. Online payment is being set up and will appear at checkout soon.'}
        </p>

        {formError ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {formError}
          </p>
        ) : null}

        {!customer ? (
          <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Have an account?{' '}
            <a href={`${prefix}/login?next=checkout`} className="font-semibold text-emerald-700 underline underline-offset-2">
              Sign in
            </a>{' '}
            for faster checkout, saved addresses and your order history — or continue as a guest below.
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
                itemsTotalMinor={cart.itemsTotal}
                promotions={cart.promotions}
                promotionDiscount={cart.promotionDiscount}
                account={customer ? { name: customer.name, email: customer.email, phone: customer.phone } : null}
                branches={branches}
                zones={zones}
                addresses={addresses.map((a) => ({
                  id: a.id,
                  label: a.label,
                  address: a.address,
                  recipientName: a.recipientName,
                  phone: a.phone,
                }))}
                reservationHours={reservationTtlHours()}
                onlinePayments={onlinePayments}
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
                          {line.available && line.promoDiscount != null && line.promoDiscount > 0 && line.promoName
                            ? ` · 🏷️ saves ${formatMoney(line.promoDiscount, symbol)}`
                            : ''}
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
                {/* Task 57 — live storewide-promotion savings (the summary
                    form folds the same figures into the payable total). */}
                {cart.promotions.map((p) => (
                  <div key={p.name} className="mt-2 flex items-center justify-between text-sm">
                    <span className="min-w-0 truncate text-emerald-700">🏷️ {p.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-emerald-700">−{formatMoney(p.discount, symbol)}</span>
                  </div>
                ))}
                {cart.promotionDiscount > 0 ? (
                  <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">
                    Promotions save you {formatMoney(cart.promotionDiscount, symbol)} — applied automatically when you place the order.
                  </p>
                ) : null}
                {cart.unavailableCount > 0 ? (
                  <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {cart.unavailableCount} unavailable item{cart.unavailableCount === 1 ? '' : 's'} will not be
                    ordered — remove {cart.unavailableCount === 1 ? 'it' : 'them'} in your cart to clean up.
                  </p>
                ) : null}
                <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                  Prices are confirmed at placement and your items are reserved while we confirm — if anything changes
                  our team will tell you on the call.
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
