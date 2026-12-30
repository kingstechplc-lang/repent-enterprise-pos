// Repent Enterprise — storefront account page (e-commerce Stage 4, Task 61 UI).
// Developed and Powered by KINGSTECH PLC.
//
// The signed-in customer's self-service hub — everything is a SERVER-rendered
// plain form (zero client JS on this page) posting urlencoded to the account
// APIs, which answer with 303 PRG back here:
//   - Order history (own orders only; each opens the detail page — where a
//     PENDING order can also be cancelled, Task 61)
//   - Saved delivery addresses (add / remove / default — max 5)
//   - Profile (display name + phone for checkout prefill; email is identity)
//   - Password change (revokes every session → redirects to sign-in)
//   - Sign out (server-side session revocation)
// Honest ?saved= / ?err= banners tell the customer what happened. Always
// noindex; robots.txt disallows the path too.
//
// Task 61 — the page was rebuilt as a proper customer portal: a brand hero
// card (avatar initial, member since), a live stats row (orders, items,
// spend — cancelled orders never count as spend), clearer order cards and
// two-column settings on wider screens. Still zero JS.
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { formatMoney } from '@/lib/money';
import { shopOrderTotal } from '@/lib/ecommerce/payments';
import {
  listShopCustomerAddresses,
  listShopCustomerOrders,
  MAX_ADDRESSES,
  shopCustomerFromCookies,
} from '@/lib/ecommerce/customers';
import { reservationTtlHours } from '@/lib/ecommerce/orders';
import { ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your account',
  robots: { index: false, follow: true },
};

const STATUS_BADGE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  CONFIRMED: 'bg-sky-50 text-sky-700 border-sky-200',
  READY: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CANCELLED: 'bg-rose-50 text-rose-600 border-rose-200',
};
const STATUS_LABEL: Record<string, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  READY: 'Ready',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

const inputCls = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none';
const cardCls = 'rounded-2xl border border-slate-200 bg-white shadow-sm';

export default async function ShopAccountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) return <ComingSoon org={org} prefix={prefix} />;

  const customer = await shopCustomerFromCookies(org.id);
  if (!customer) {
    redirect(`${prefix}/login?next=account`);
  }

  const sp = await searchParams;
  const err = typeof sp.err === 'string' ? sp.err.slice(0, 300) : null;
  const saved = typeof sp.saved === 'string' && sp.saved === 'profile' || sp.saved === 'address'
    ? (sp.saved as string)
    : null;

  const [addresses, orders] = await Promise.all([
    listShopCustomerAddresses(org.id, customer.id),
    listShopCustomerOrders(org.id, customer.id, 1, 50),
  ]);
  const symbol = org.currencySymbol || 'GH₵';

  // The live stats: cancelled orders never count as spend — the honest
  // lifetime picture of this customer's relationship with the shop.
  const activeOrders = orders.items.filter((o) => o.status !== 'CANCELLED');
  const itemsBought = activeOrders.reduce((s, o) => s + o.itemCount, 0);
  const totalSpent = activeOrders.reduce((s, o) => s + shopOrderTotal(o), 0);
  const memberSince = new Date(customer.createdAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const initial = (customer.name.trim()[0] ?? customer.email[0] ?? '?').toUpperCase();

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <p className="text-xs text-slate-500">
          <Link href={`${prefix}/`} className="hover:text-emerald-700">Home</Link> / <span aria-current="page" className="font-medium text-slate-700">Your account</span>
        </p>

        {/* ---------------- Hero card ---------------- */}
        <section
          aria-labelledby="account-heading"
          className="mt-4 overflow-hidden rounded-2xl border border-emerald-700/30 bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-900 text-white shadow-md"
        >
          <div className="flex flex-wrap items-center gap-4 p-5 sm:p-6">
            <span
              aria-hidden="true"
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-white/40 bg-white/15 text-2xl font-bold backdrop-blur"
            >
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <h1 id="account-heading" className="truncate text-2xl font-bold sm:text-3xl">Hello, {customer.name.split(' ')[0]}</h1>
              <p className="truncate text-sm text-emerald-50/90">{customer.email}</p>
              <p className="mt-0.5 text-xs text-emerald-100/70">
                Customer since {memberSince}
                {customer.phone ? ` · ${customer.phone}` : ''}
              </p>
            </div>
            <form method="post" action="/api/public/shop/auth/logout">
              <button
                type="submit"
                className="rounded-full border border-white/40 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
              >
                Sign out
              </button>
            </form>
          </div>
          <div className="grid grid-cols-3 divide-x divide-white/15 border-t border-white/15 bg-white/5 text-center">
            <div className="px-2 py-3">
              <p className="text-lg font-bold tabular-nums sm:text-xl">{activeOrders.length}</p>
              <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-100/80">Orders</p>
            </div>
            <div className="px-2 py-3">
              <p className="text-lg font-bold tabular-nums sm:text-xl">{itemsBought}</p>
              <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-100/80">Items</p>
            </div>
            <div className="px-2 py-3">
              <p className="text-lg font-bold tabular-nums sm:text-xl">{formatMoney(totalSpent, symbol)}</p>
              <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-100/80">Spent</p>
            </div>
          </div>
        </section>

        {saved ? (
          <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            {saved === 'profile' ? 'Your details were saved.' : 'Your addresses were updated.'}
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {err}
          </p>
        ) : null}

        {/* ---------------- Order history ---------------- */}
        <section aria-labelledby="orders-heading" className="mt-10">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="orders-heading" className="text-lg font-bold">Your orders</h2>
            <p className="text-xs text-slate-500">
              Pending orders hold your items for {reservationTtlHours()} hours while our team confirms them by phone.
            </p>
          </div>
          {orders.items.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
              No orders yet. Orders you place — as a guest with this email or signed in — appear here.
            </p>
          ) : (
            <ul className="mt-3 space-y-3" aria-label="Your orders">
              {orders.items.map((o) => (
                <li
                  key={o.id}
                  className="flex items-stretch overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:border-emerald-300 hover:shadow-md"
                >
                  <Link
                    href={`${prefix}/account/o/${encodeURIComponent(o.number)}`}
                    className="min-w-0 flex-1 p-4 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-emerald-500"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold tabular-nums">{o.number}</span>
                      <span className="text-xs text-slate-400">
                        {new Date(o.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      {o.itemCount} item{o.itemCount === 1 ? '' : 's'} · {o.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup'}
                    </span>
                    <span className="mt-2 flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[o.status] ?? 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                        {STATUS_LABEL[o.status] ?? o.status}
                      </span>
                      {o.couponCode && o.discountAmount > 0 ? (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          {o.couponCode} −{formatMoney(o.discountAmount, symbol)}
                        </span>
                      ) : null}
                      <span className="font-bold tabular-nums text-emerald-700">{formatMoney(shopOrderTotal(o), symbol)}</span>
                    </span>
                    {o.status === 'PENDING' ? (
                      <span className="mt-1 block text-[11px] text-amber-700">
                        Still pending — you can cancel it from the order page.
                      </span>
                    ) : null}
                  </Link>
                  {/* Task 54 — the instant receipt for this order. */}
                  <Link
                    href={`${prefix}/account/o/${encodeURIComponent(o.number)}/receipt`}
                    aria-label={`Receipt for order ${o.number}`}
                    className="flex items-center gap-1.5 border-l border-slate-100 px-3 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-50 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-emerald-500"
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                      <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M6 14h12v7H6z" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Receipt
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ---------------- Saved addresses ---------------- */}
        <section aria-labelledby="addresses-heading" className="mt-10">
          <h2 id="addresses-heading" className="text-lg font-bold">Saved delivery addresses</h2>
          <p className="mt-1 text-xs text-slate-500">
            The address text is copied onto each order at placement — editing or removing a saved address never changes a placed order.
          </p>
          {addresses.length > 0 ? (
            <ul className="mt-3 grid gap-3 sm:grid-cols-2" aria-label="Saved addresses">
              {addresses.map((a) => (
                <li key={a.id} className={`${cardCls} p-4`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {a.label}
                        {a.isDefault ? (
                          <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">Default</span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-sm text-slate-600">{a.address}</p>
                      <p className="text-xs text-slate-400">{a.recipientName} · {a.phone}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    {!a.isDefault ? (
                      <form method="post" action="/api/public/shop/account/addresses">
                        <input type="hidden" name="action" value="default" />
                        <input type="hidden" name="addressId" value={a.id} />
                        <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-emerald-400 hover:text-emerald-700">
                          Make default
                        </button>
                      </form>
                    ) : null}
                    <form method="post" action="/api/public/shop/account/addresses">
                      <input type="hidden" name="action" value="remove" />
                      <input type="hidden" name="addressId" value={a.id} />
                      <button type="submit" className="rounded-lg px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50">
                        Remove
                      </button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-sm text-slate-500">
              No saved addresses yet — save one below or tick the box at checkout.
            </p>
          )}

          {addresses.length < MAX_ADDRESSES ? (
            <form method="post" action="/api/public/shop/account/addresses" className={`mt-4 ${cardCls} bg-slate-50 p-4 sm:p-5`}>
              <input type="hidden" name="action" value="add" />
              <p className="text-sm font-semibold">Add a new address</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="addr-label" className="block text-xs font-semibold text-slate-600">Label</label>
                  <input id="addr-label" name="label" type="text" maxLength={60} placeholder="e.g. Home" className={inputCls} />
                </div>
                <div>
                  <label htmlFor="addr-phone" className="block text-xs font-semibold text-slate-600">Phone for this address</label>
                  <input id="addr-phone" name="phone" type="tel" maxLength={40} required placeholder="e.g. 024 000 0000" className={inputCls} />
                </div>
              </div>
              <label htmlFor="addr-recipient" className="mt-3 block text-xs font-semibold text-slate-600">Recipient name</label>
              <input id="addr-recipient" name="recipientName" type="text" required minLength={2} maxLength={120} defaultValue={customer.name} className={inputCls} />
              <label htmlFor="addr-text" className="mt-3 block text-xs font-semibold text-slate-600">Full address</label>
              <textarea id="addr-text" name="address" rows={2} required minLength={10} maxLength={500} placeholder="House number, street, area, town…" className={inputCls} />
              <button
                type="submit"
                className="mt-4 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
              >
                Save address
              </button>
            </form>
          ) : (
            <p className="mt-4 text-xs text-slate-500">You have reached the {MAX_ADDRESSES}-address limit — remove one to add another.</p>
          )}
        </section>

        {/* ---------------- Profile + password (two columns on wider screens) ---------------- */}
        <section aria-labelledby="details-heading" className="mt-10">
          <h2 id="details-heading" className="text-lg font-bold">Your details</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <form method="post" action="/api/public/shop/account/profile" className={`${cardCls} p-4`}>
              <p className="text-sm font-semibold">Profile</p>
              <label htmlFor="prof-name" className="mt-3 block text-xs font-semibold text-slate-600">Full name</label>
              <input id="prof-name" name="name" type="text" required minLength={2} maxLength={120} defaultValue={customer.name} className={inputCls} />
              <label htmlFor="prof-phone" className="mt-3 block text-xs font-semibold text-slate-600">Phone</label>
              <input id="prof-phone" name="phone" type="tel" maxLength={40} defaultValue={customer.phone ?? ''} placeholder="e.g. 024 000 0000" className={inputCls} />
              <p className="mt-1 text-[11px] text-slate-500">Used to prefill checkout — each order also stores its own copy.</p>
              <label htmlFor="prof-birthday" className="mt-3 block text-xs font-semibold text-slate-600">Birthday</label>
              <input
                id="prof-birthday" name="birthday" type="date"
                defaultValue={customer.birthday ? String(customer.birthday).slice(0, 10) : ''}
                className={inputCls}
              />
              <p className="mt-1 text-[11px] text-slate-500">A little something on your day — only if you opted into offers.</p>
              <button
                type="submit"
                className="mt-4 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
              >
                Save details
              </button>
            </form>
            <form method="post" action="/api/public/shop/account/password" className={`${cardCls} p-4`}>
              <p className="text-sm font-semibold">Change password</p>
              <label htmlFor="pw-current" className="mt-3 block text-xs font-semibold text-slate-600">Current password</label>
              <input id="pw-current" name="currentPassword" type="password" required maxLength={128} autoComplete="current-password" className={inputCls} />
              <label htmlFor="pw-new" className="mt-3 block text-xs font-semibold text-slate-600">New password</label>
              <input id="pw-new" name="newPassword" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={inputCls} />
              <p className="mt-1 text-[11px] text-slate-500">
                At least 8 characters. Changing it signs out all your devices (including this one).
              </p>
              <button
                type="submit"
                className="mt-4 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
              >
                Change password
              </button>
            </form>
          </div>
        </section>

        {/* ---------------- Danger zone (Stage 8 §17.8 — right to erasure) ---------------- */}
        <section aria-labelledby="delete-heading" className="mt-10">
          <h2 id="delete-heading" className="text-lg font-bold">Delete your account</h2>
          <p className="mt-1 text-xs text-slate-500">
            Erases your account, saved addresses and saved sign-ins immediately — see our{' '}
            <Link href={`${prefix}/privacy`} className="font-semibold text-emerald-700 hover:text-emerald-800">privacy notice</Link> for
            what is kept (your order records stay in the business&apos;s books for accounting, without a link to an account).
          </p>
          <form method="post" action="/api/public/shop/account" className="mt-3 rounded-xl border border-rose-200 bg-rose-50/50 p-4 shadow-sm sm:max-w-md">
            <input type="hidden" name="action" value="delete" />
            <label htmlFor="del-confirm" className="block text-xs font-semibold text-rose-700">
              Type DELETE to confirm
            </label>
            <input
              id="del-confirm" name="confirm" type="text" required maxLength={10} autoComplete="off"
              placeholder="DELETE" spellCheck={false}
              className="mt-1.5 w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm uppercase tracking-widest focus:border-rose-500 focus:outline-none"
            />
            <button
              type="submit"
              className="mt-4 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-rose-700"
            >
              Delete my account permanently
            </button>
          </form>
        </section>
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
