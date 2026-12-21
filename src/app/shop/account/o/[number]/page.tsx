// Repent Enterprise — customer order detail page (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// A signed-in customer's OWN order detail — the lookup is scoped by
// customerId: someone else's order number simply does not exist here (404,
// never an enumeration oracle). Renders the snapshotted items, the honest
// timeline (staff appear as "our team" — no staff names on the public
// surface), the cancellation reason when cancelled, and the COD contract.
// Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { formatMoney } from '@/lib/money';
import { getShopCustomerOrder, shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import { getReturnRequestForOrder } from '@/lib/ecommerce/returns';
import { reservationTtlHours } from '@/lib/ecommerce/orders';
import { findAccountShopOrderForPayment, getPublicPaymentState, shopOrderTotal } from '@/lib/ecommerce/payments';
import { parsePromotionsApplied } from '@/lib/ecommerce/promotions';
import { ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../../../_lib';
import { ReturnRequestForm, ShopPaymentPanel, type ShopPaymentState } from '../../../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your order',
  robots: { index: false, follow: true },
};

const inputCls = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none';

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

export default async function CustomerOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ number: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) return <ComingSoon org={org} prefix={prefix} />;

  const { number } = await params;
  const sp = await searchParams;
  const bannerSaved = sp.saved === 'cancelled' ? 'cancelled' : null;
  const bannerErr = typeof sp.err === 'string' ? sp.err.slice(0, 300) : null;
  const customer = await shopCustomerFromCookies(org.id);
  if (!customer) {
    // Signed-out visitors have no order history — sign in first.
    redirect(`${prefix}/login?next=account`);
  }
  const order = await getShopCustomerOrder(org.id, customer.id, decodeURIComponent(number)).catch(() => null);
  const symbol = org.currencySymbol || 'GH₵';

  // Stage 5: the payment panel for this customer's OWN online order — the
  // shop session IS the authorization here (no token needed).
  let paymentState: ShopPaymentState | null = null;
  if (order && order.paymentMethod === 'PAYSTACK') {
    const payable = await findAccountShopOrderForPayment(org.id, customer.id, order.number).catch(() => null);
    const state = payable ? await getPublicPaymentState(payable).catch(() => null) : null;
    if (state) {
      // Dates become strings across the RSC boundary — the client type says so.
      paymentState = {
        ...state,
        attempt: state.attempt ? { ...state.attempt, expiresAt: String(state.attempt.expiresAt) } : null,
      };
    }
  }

  // Stage 7 — the return request for this order, if any (at most one per
  // order; COMPLETED orders may file one when none exists yet).
  const returnRequest = order ? await getReturnRequestForOrder(org.id, customer.id, order.id).catch(() => null) : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <p className="text-xs text-slate-500">
          <Link href={`${prefix}/`} className="hover:text-emerald-700">Home</Link> /{' '}
          <Link href={`${prefix}/account`} className="hover:text-emerald-700">Your account</Link> /{' '}
          <span aria-current="page" className="font-medium text-slate-700">Your order</span>
        </p>

        {!order ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="font-semibold text-slate-700">Order not found</p>
            <p className="mt-1 text-sm text-slate-500">
              This order does not belong to your account. Check the order number, or call us if you think something is wrong.
            </p>
            <Link href={`${prefix}/account`} className="mt-4 inline-block rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700">
              Back to your account
            </Link>
          </div>
        ) : (
          <div className="mt-4 space-y-6">
            {bannerSaved === 'cancelled' ? (
              <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
                Your order was cancelled — the items we were holding for you are back on the shelf.
              </p>
            ) : null}
            {bannerErr ? (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
                {bannerErr}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold tabular-nums sm:text-3xl">{order.number}</h1>
                <p className="mt-1 text-sm text-slate-500">
                  Placed {new Date(order.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-3 py-1 text-xs font-bold ${STATUS_BADGE[order.status] ?? 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                  {STATUS_LABEL[order.status] ?? order.status}
                </span>
                {order.paymentMethod === 'PAYSTACK' ? (
                  <span className={`rounded-full border px-3 py-1 text-xs font-bold ${order.paymentStatus === 'PAID' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                    {order.paymentStatus === 'PAID' ? 'Paid online' : 'Online payment'}
                  </span>
                ) : null}
                {/* Task 54 — the instant receipt lives in the account. */}
                <Link
                  href={`${prefix}/account/o/${encodeURIComponent(order.number)}/receipt`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                    <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M6 14h12v7H6z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Receipt
                </Link>
              </div>
            </div>

            {order.status === 'CANCELLED' && order.cancelReason ? (
              <p role="note" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                This order was cancelled: {order.cancelReason}
              </p>
            ) : null}

            {/* Task 61 — customer self-cancellation: a PENDING order (before
                our confirmation call) can be cancelled here, zero JS. The
                honest contract lives in the copy: stock returns to the shelf,
                a paid or confirmed order needs us instead. */}
            {order.status === 'PENDING' && order.paymentStatus !== 'PAID' ? (
              <details className="rounded-xl border border-rose-200 bg-rose-50/50 p-4 shadow-sm">
                <summary className="cursor-pointer select-none text-sm font-bold text-rose-700">
                  Cancel this order
                  <span className="mt-0.5 block text-xs font-normal text-rose-600/80">
                    You can cancel while it is still pending — after we confirm it by phone, talk to us instead.
                  </span>
                </summary>
                <form method="post" action="/api/public/shop/account/orders" className="mt-3 rounded-lg border border-rose-200 bg-white p-3">
                  <input type="hidden" name="action" value="cancel" />
                  <input type="hidden" name="orderNumber" value={order.number} />
                  <label htmlFor="cancel-reason" className="block text-xs font-semibold text-slate-600">
                    Why are you cancelling?
                  </label>
                  <textarea
                    id="cancel-reason" name="reason" rows={2} required minLength={3} maxLength={300}
                    placeholder="e.g. I found it in town — thanks!"
                    className={inputCls}
                  />
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                    Cancelling releases the items we were holding for you — they go back on the shelf immediately. Paid
                    orders and orders already confirmed by our team cannot be cancelled here; WhatsApp or call us and we
                    will sort it out together.
                  </p>
                  <button
                    type="submit"
                    className="mt-3 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-rose-700"
                  >
                    Cancel my order
                  </button>
                </form>
              </details>
            ) : null}

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Items</h2>
              <ul className="mt-3 divide-y divide-slate-100">
                {order.items.map((it) => (
                  <li key={it.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                    <span>
                      <span className="font-medium">{it.name}</span>
                      <span className="block text-xs text-slate-500">{formatMoney(it.unitPrice, symbol)} each</span>
                    </span>
                    <span className="whitespace-nowrap tabular-nums">
                      ×{it.quantity} = <span className="font-semibold">{formatMoney(it.lineTotal, symbol)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex items-center justify-between border-t border-slate-200 pt-3 text-sm font-bold">
                <span>Items total</span>
                <span className="tabular-nums text-emerald-700">{formatMoney(order.itemsTotal, symbol)}</span>
              </div>
              {/* Task 57 — snapshotted storewide-promotion savings on this
                  order (names from the same snapshot; totals derive from
                  shopOrderTotal exactly like every other money surface). */}
              {order.promotionDiscount > 0 ? (
                <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-sm">
                  <span>Promotions{(() => {
                    const names = [...new Set(parsePromotionsApplied(order.promotionsApplied).map((p) => p.name))];
                    return names.length > 0 ? ` — ${names.join(', ')}` : '';
                  })()}</span>
                  <span className="tabular-nums text-emerald-700">−{formatMoney(order.promotionDiscount, symbol)}</span>
                </div>
              ) : null}
              {order.discountAmount > 0 ? (
                <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-sm">
                  <span>Coupon{order.couponCode ? ` — ${order.couponCode}` : ''}</span>
                  <span className="tabular-nums text-emerald-700">−{formatMoney(order.discountAmount, symbol)}</span>
                </div>
              ) : null}
              {order.deliveryFee > 0 || order.discountAmount > 0 || order.promotionDiscount > 0 ? (
                <>
                  {order.deliveryFee > 0 ? (
                    <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-sm">
                      <span>Delivery fee{order.deliveryZoneName ? ` — ${order.deliveryZoneName}` : ''}</span>
                      <span className="tabular-nums">{formatMoney(order.deliveryFee, symbol)}</span>
                    </div>
                  ) : null}
                  <div className="mt-1 flex items-center justify-between border-t border-slate-200 pt-2 text-sm font-bold">
                    <span>Total</span>
                    <span className="tabular-nums text-emerald-700">{formatMoney(shopOrderTotal(order), symbol)}</span>
                  </div>
                </>
              ) : null}
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                {order.paymentMethod === 'PAYSTACK'
                  ? order.paymentStatus === 'PAID'
                    ? 'Paid online — nothing more to pay. '
                    : 'Pay online from the panel below — the order confirms itself when the payment verifies. '
                    : 'Payment is settled when you collect or on delivery. '}
                {order.fulfilment === 'DELIVERY'
                  ? order.deliveryFee > 0
                    ? 'The delivery fee for your area is included in the total above.'
                    : 'Delivery fees are quoted on the confirmation call.'
                  : ''}
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Fulfilment</h2>
                <p className="mt-2 text-sm font-semibold">{order.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup in shop'}</p>
                {order.fulfilment === 'DELIVERY' && order.address ? (
                  <p className="mt-1 text-sm text-slate-600">{order.address}</p>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">Collect at our shop once our team confirms.</p>
                )}
                {order.fulfilment === 'DELIVERY' && order.deliveryZoneName ? (
                  <p className="mt-1 text-xs text-slate-500">
                    Delivery area: <span className="font-semibold text-slate-700">{order.deliveryZoneName}</span>
                    {order.deliveryFee > 0 ? (
                      <>
                        {' '}— fee <span className="font-semibold">{formatMoney(order.deliveryFee, symbol)}</span>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {/* Task 54 — the parcel on this order, when our team has packed it. */}
                {order.parcel && order.parcel.status !== 'VOID' ? (
                  <p className="mt-2 inline-flex flex-wrap items-center gap-x-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                    <span className="font-semibold text-slate-700">Parcel</span>
                    <span className="font-mono font-semibold text-emerald-700">{order.parcel.code}</span>
                    <span className="font-medium text-slate-500">
                      {order.parcel.status === 'PACKED'
                        ? 'packed and sealed for you'
                        : order.parcel.status === 'DISPATCHED'
                          ? 'dispatched from our shop'
                          : 'created — being prepared'}
                    </span>
                  </p>
                ) : null}
                {order.note ? (
                  <p className="mt-2 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-600">Your note: “{order.note}”</p>
                ) : null}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">What happens next</h2>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-relaxed text-slate-600">
                  <li>We call your phone number to confirm the order.</li>
                  {order.status === 'PENDING' ? (
                    <li>Your items stay reserved for {reservationTtlHours()} hours pending confirmation.</li>
                  ) : null}
                  <li>We prepare your order and let you know it is ready.</li>
                  {order.paymentMethod === 'PAYSTACK' ? (
                    order.paymentStatus === 'PAID'
                      ? <li>You collect your order — it is already paid online.</li>
                      : <li>Pay online below — the order confirms itself the moment the payment verifies.</li>
                  ) : (
                    <li>You collect and pay — or pay on delivery.</li>
                  )}
                </ol>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Order timeline</h2>
              <ol className="mt-3 space-y-2 border-l-2 border-emerald-200 pl-4">
                {order.events.map((ev) => (
                  <li key={ev.id} className="relative text-xs">
                    <span aria-hidden className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
                    <p className="font-semibold text-slate-700">
                      {STATUS_LABEL[ev.toStatus] ?? ev.toStatus}
                      <span className="ml-2 font-normal text-slate-400">
                        {new Date(ev.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </p>
                    <p className="text-slate-500">{ev.note ?? (ev.fromStatus ? 'Updated by our team' : 'Placed from the online shop')}</p>
                  </li>
                ))}
              </ol>
            </div>

            {order.status === 'COMPLETED' ? (
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Returns</h2>
                {returnRequest ? (
                  <div className="mt-2">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                      Return request
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                          returnRequest.status === 'RESOLVED'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : returnRequest.status === 'REJECTED'
                              ? 'border-rose-200 bg-rose-50 text-rose-700'
                              : 'border-amber-200 bg-amber-50 text-amber-700'
                        }`}
                      >
                        {returnRequest.status === 'RESOLVED' ? 'Resolved' : returnRequest.status === 'REJECTED' ? 'Rejected' : 'Open — our team is on it'}
                      </span>
                    </p>
                    <p className="mt-1.5 text-sm text-slate-600">
                      {returnRequest.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Reason: “{returnRequest.reason}”</p>
                    {returnRequest.staffNote ? (
                      <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        Our team’s reply: “{returnRequest.staffNote}”
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-2">
                    <p className="text-xs leading-relaxed text-slate-500">
                      Not happy with something? Request a return — our team will contact you to arrange it. Goods are
                      checked on arrival and refunds follow your payment method.
                    </p>
                    <div className="mt-3">
                      <ReturnRequestForm
                        orderNumber={order.number}
                        items={order.items.map((it) => ({ id: it.id, name: it.name, quantity: it.quantity }))}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {paymentState ? (
              <ShopPaymentPanel o={order.number} pt={null} symbol={symbol} initial={paymentState} />
            ) : null}
          </div>
        )}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
