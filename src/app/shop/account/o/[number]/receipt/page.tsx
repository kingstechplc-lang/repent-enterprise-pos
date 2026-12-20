// Repent Enterprise — customer order RECEIPT page (e-commerce Task 54).
// Developed and Powered by KINGSTECH PLC.
//
// A signed-in customer's OWN order receipt — available INSTANTLY after
// checkout (the very next request renders it; there is nothing to "send" or
// generate asynchronously: the receipt IS the order's immutable snapshot).
// Scoped exactly like the order detail: another customer's number simply
// does not exist here (404). The receipt carries id="report-print" — the
// app-wide A4 report print target — so the Print button (a tiny client
// island) is just window.print(), and even WITHOUT JavaScript the
// browser's own Print menu prints the receipt alone on paper.
// Prices/fees/discount are the snapshotted integers from placement;
// the payment line tells the honest story (due on delivery vs paid).
// Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { formatMoney } from '@/lib/money';
import { getShopCustomerOrder, shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import { shopOrderTotal } from '@/lib/ecommerce/payments';
import { parsePromotionsApplied } from '@/lib/ecommerce/promotions';
import { BRAND_CREDIT } from '@/lib/branding';
import { ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../../../../_lib';
import { PrintReceiptButton } from '../../../../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your receipt',
  robots: { index: false, follow: true },
};

const PARCEL_LABEL: Record<string, string> = {
  CREATED: 'parcel created',
  PACKED: 'packed and sealed',
  DISPATCHED: 'dispatched from our shop',
};

export default async function CustomerReceiptPage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) return <ComingSoon org={org} prefix={prefix} />;

  const { number } = await params;
  const customer = await shopCustomerFromCookies(org.id);
  if (!customer) {
    redirect(`${prefix}/login?next=account`);
  }
  const order = await getShopCustomerOrder(org.id, customer.id, decodeURIComponent(number)).catch(() => null);
  const symbol = org.currencySymbol || 'GH₵';

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
        <p className="text-xs text-slate-500">
          <Link href={`${prefix}/`} className="hover:text-emerald-700">Home</Link> /{' '}
          <Link href={`${prefix}/account`} className="hover:text-emerald-700">Your account</Link> /{' '}
          {order ? (
            <Link href={`${prefix}/account/o/${encodeURIComponent(order.number)}`} className="hover:text-emerald-700">Your order</Link>
          ) : (
            <span>Your order</span>
          )} / <span aria-current="page" className="font-medium text-slate-700">Receipt</span>
        </p>

        {!order ? (
          <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="font-semibold text-slate-700">Receipt not available</p>
            <p className="mt-1 text-sm text-slate-500">
              This order does not belong to your account. Check the order number, or call us if you think something is wrong.
            </p>
            <Link href={`${prefix}/account`} className="mt-4 inline-block rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700">
              Back to your account
            </Link>
          </div>
        ) : (
          <>
            {/* Actions — above the sheet so they stay visible on small screens. */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <PrintReceiptButton />
              <Link
                href={`${prefix}/account/o/${encodeURIComponent(order.number)}`}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:border-emerald-400 hover:text-emerald-700"
              >
                Back to order
              </Link>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Or use your browser&rsquo;s Print menu (Ctrl+P) — the receipt prints on its own, without the rest of the page. You can
              also choose &ldquo;Save as PDF&rdquo; instead of a printer.
            </p>

            {/* ============ THE RECEIPT (print target) ============ */}
            <div
              id="report-print"
              className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm sm:p-9"
            >
              {/* Header */}
              <div className="flex flex-col items-center gap-1.5 border-b border-slate-200 pb-5 text-center">
                <img src="/brand/logo-emblem-192.png" alt="" width={64} height={64} className="h-16 w-16 rounded-md object-contain" />
                <p className="text-xl font-extrabold tracking-tight">{org.name}</p>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-700">Online Shop</p>
                {org.address ? <p className="text-xs text-slate-500">{org.address}</p> : null}
                {org.phone ? <p className="text-xs text-slate-500">Tel: {org.phone}</p> : null}
                {org.email ? <p className="text-xs text-slate-500">{org.email}</p> : null}
                <p className="mt-2 text-sm font-bold uppercase tracking-[0.18em] text-slate-700">Order receipt</p>
              </div>

              {/* Meta */}
              <div className="grid gap-x-8 gap-y-1 border-b border-slate-200 py-4 text-xs sm:grid-cols-2">
                <p className="text-sm font-bold tabular-nums sm:col-span-2">{order.number}</p>
                <p><span className="text-slate-400">Date placed: </span>{new Date(order.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
                <p><span className="text-slate-400">Customer: </span><span className="font-semibold">{customer.name}</span></p>
                <p><span className="text-slate-400">Fulfilment: </span>{order.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup in shop'}</p>
                <p><span className="text-slate-400">Order status: </span><span className="font-semibold">{order.status}</span></p>
                {order.fulfilment === 'DELIVERY' && order.address ? (
                  <p className="sm:col-span-2"><span className="text-slate-400">Deliver to: </span>{order.address}</p>
                ) : null}
                {order.parcel && order.parcel.status !== 'VOID' ? (
                  <p className="sm:col-span-2">
                    <span className="text-slate-400">Parcel: </span>
                    <span className="font-mono font-semibold">{order.parcel.code}</span>
                    <span className="text-slate-500"> — {PARCEL_LABEL[order.parcel.status] ?? order.parcel.status.toLowerCase()}</span>
                  </p>
                ) : null}
              </div>

              {/* Items */}
              <table className="w-full border-b border-slate-200 py-2 text-sm">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-slate-400">
                    <th className="py-2 text-left font-semibold">Item</th>
                    <th className="py-2 text-right font-semibold">Unit</th>
                    <th className="py-2 text-right font-semibold">Qty</th>
                    <th className="py-2 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((it) => (
                    <tr key={it.id} className="border-t border-slate-100">
                      <td className="py-2 pr-2 font-medium">{it.name}</td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(it.unitPrice, symbol)}</td>
                      <td className="py-2 text-right tabular-nums">{it.quantity}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(it.lineTotal, symbol)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals */}
              <div className="space-y-1.5 py-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Items total</span>
                  <span className="tabular-nums">{formatMoney(order.itemsTotal, symbol)}</span>
                </div>
                {/* Task 57 — snapshotted storewide-promotion savings. */}
                {order.promotionDiscount > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Promotions{(() => {
                      const names = [...new Set(parsePromotionsApplied(order.promotionsApplied).map((p) => p.name))];
                      return names.length > 0 ? ` — ${names.join(', ')}` : '';
                    })()}</span>
                    <span className="tabular-nums text-emerald-700">−{formatMoney(order.promotionDiscount, symbol)}</span>
                  </div>
                ) : null}
                {order.discountAmount > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Coupon{order.couponCode ? ` — ${order.couponCode}` : ''}</span>
                    <span className="tabular-nums text-emerald-700">−{formatMoney(order.discountAmount, symbol)}</span>
                  </div>
                ) : null}
                {order.deliveryFee > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Delivery fee{order.deliveryZoneName ? ` — ${order.deliveryZoneName}` : ''}</span>
                    <span className="tabular-nums">{formatMoney(order.deliveryFee, symbol)}</span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-base font-bold">
                  <span>Total</span>
                  <span className="tabular-nums text-emerald-700">{formatMoney(shopOrderTotal(order), symbol)}</span>
                </div>
                <div className="pt-1.5">
                  {order.status === 'CANCELLED' ? (
                    <p className="text-xs font-semibold text-rose-700">
                      This order was cancelled — nothing is owed and nothing will be delivered.
                    </p>
                  ) : order.paymentMethod === 'PAYSTACK' ? (
                    order.paymentStatus === 'PAID' ? (
                      <p className="text-xs font-semibold text-emerald-700">
                        Paid online{order.paidAt ? ` — ${new Date(order.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''} · verified
                      </p>
                    ) : (
                      <p className="text-xs font-semibold text-amber-700">Online payment pending — this receipt is not paid yet.</p>
                    )
                  ) : order.paymentStatus === 'PAID' ? (
                    <p className="text-xs font-semibold text-emerald-700">
                      Paid{order.paidAt ? ` — ${new Date(order.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''} at handover.
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-amber-700">
                      Payment due on {order.fulfilment === 'DELIVERY' ? 'delivery' : 'collection'} — please have it ready.
                    </p>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="border-t border-dashed border-slate-300 pt-4 text-center">
                <p className="text-sm font-semibold text-slate-700">Thank you for shopping with us!</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Prices and totals are the snapshot taken when you placed the order. This receipt stays in your account —
                  print or save it anytime.
                </p>
                <p className="mt-2 text-[11px] font-semibold text-slate-600">{BRAND_CREDIT}</p>
              </div>
            </div>
          </>
        )}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
