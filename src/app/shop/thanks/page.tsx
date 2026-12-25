// Repent Enterprise — storefront order thank-you page (e-commerce Stages 3–5).
// Developed and Powered by KINGSTECH PLC.
//
// The PRG landing page for a placed order (form path) and the fetch path's
// final navigation target. HONESTY: shows ONLY the order number by default —
// no personal data, no items, no totals. An order number alone never becomes
// an enumeration oracle for details.
//
// Stage 5 — the ONLINE PAYMENT panel: for PAYSTACK orders it renders when the
// visitor holds a VALID capability — the one-time payment token from the
// placement redirect (?pt=) OR a signed-in session that owns the order.
// Everyone else sees the generic card exactly as before. The hosted-checkout
// return (?payref=) is verified ONCE server-side on render (throttled by the
// attempt's lastCheckedAt); the client island keeps polling afterwards.
// Task 74: the render may verify with Paystack on this PUBLIC page — the
// Dashboard-stored gateway credentials are loaded first (no authenticated
// route() wrapper ran the loader here).
// Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { db } from '@/lib/db';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { reservationTtlHours } from '@/lib/ecommerce/orders';
import { shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import {
  findShopOrderForPayment,
  findAccountShopOrderForPayment,
  getPublicPaymentState,
  SHOP_ORDER_NUMBER_RE,
} from '@/lib/ecommerce/payments';
import { GATEWAY_PENDING_STATUSES, syncGatewayPayment } from '@/lib/payments/gateway';
import { ensureIntegrationCredentials } from '@/lib/integrations-config';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { ShopPaymentPanel, type ShopPaymentState } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Order received',
  robots: { index: false, follow: true },
};

// PSK-ORD-000001-AB12CD34 (Paystack reference built from the order number).
const PAYREF_RE = /^PSK-[A-Za-z0-9.=]{2,24}-[A-Z0-9]{4,12}$/;

export default async function ShopThanksPage({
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
  const raw = typeof sp.o === 'string' ? sp.o.trim() : '';
  const number = SHOP_ORDER_NUMBER_RE.test(raw) ? raw : null;
  const pt = typeof sp.pt === 'string' ? sp.pt.trim().slice(0, 128) || null : null;
  const payref = typeof sp.payref === 'string' ? sp.payref.trim().slice(0, 60) : '';
  const perr = typeof sp.perr === 'string' ? sp.perr.trim().slice(0, 200) || null : null;
  const customer = await shopCustomerFromCookies(org.id).catch(() => null);

  // ---- Payment panel authorization: a valid token OR the signed-in owner ----
  let paymentState: ShopPaymentState | null = null;
  if (number) {
    const payable = pt
      ? await findShopOrderForPayment(org.id, number, pt).catch(() => null)
      : customer
        ? await findAccountShopOrderForPayment(org.id, customer.id, number).catch(() => null)
        : null;

    if (payable && payable.paymentMethod === 'PAYSTACK') {
      // Task 74: public render path — the dashboard-stored gateway credentials
      // must be in process.env BEFORE the hosted-checkout verification and the
      // payment-state projection below (cached per TTL window; env-only on DB
      // failure).
      await ensureIntegrationCredentials(org.id);
      // Hosted-checkout return: verify ONCE server-side (the same 5-second
      // throttle the POS status route uses — a rendered page never hammers
      // Paystack). The island polls afterwards.
      if (PAYREF_RE.test(payref)) {
        const attempt = await db.gatewayPayment.findFirst({
          where: { reference: payref, shopOrderId: payable.id, orgId: org.id },
        });
        if (attempt && GATEWAY_PENDING_STATUSES.includes(attempt.status as any)) {
          const fresh = attempt.lastCheckedAt && Date.now() - attempt.lastCheckedAt.getTime() < 5000;
          if (!fresh) await syncGatewayPayment(attempt, 'redirect').catch(() => null);
        }
      }
      const state = await getPublicPaymentState(payable).catch(() => null);
      if (state) {
        // Dates become strings across the RSC boundary — the client type says so.
        paymentState = {
          ...state,
          attempt: state.attempt ? { ...state.attempt, expiresAt: String(state.attempt.expiresAt) } : null,
        };
      }
    }
  }

  const paid = paymentState?.order.paymentStatus === 'PAID';
  const symbol = org.currencySymbol || 'GH₵';

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Order received' }]} />

        {number ? (
          <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-8 text-center shadow-sm">
            <div aria-hidden="true" className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-2xl font-bold text-white">
              {paid ? '✓' : '✓'}
            </div>
            <h1 className="mt-4 text-2xl font-bold text-emerald-900 sm:text-3xl">
              {paid ? 'Thank you — paid and confirmed!' : 'Thank you — your order was received!'}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-emerald-900/80">
              Your order number is{' '}
              <span className="rounded-lg bg-white px-2.5 py-1 font-bold tabular-nums text-emerald-800 ring-1 ring-emerald-200">
                {number}
              </span>
            </p>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-emerald-900/70">
              {paid
                ? `Your payment verified and the order is confirmed. Our team prepares it now and calls the phone number you gave to arrange ${paymentState?.order.fulfilment === 'DELIVERY' ? 'delivery' : 'pickup'}.`
                : `Your items are reserved for ${reservationTtlHours()} hours while our team calls the phone number you gave to confirm the details and arrange pickup or delivery.${paymentState ? ' Complete your online payment below to confirm the order automatically.' : ''} Please keep your phone within reach.`}
            </p>
            {customer ? (
              <p className="mt-3 text-sm text-emerald-900/70">
                This order is in{' '}
                <Link href={`${prefix}/account`} className="font-semibold underline underline-offset-2">
                  your account history
                </Link>
                {number ? (
                  <>
                    {' '}— and its{' '}
                    <Link href={`${prefix}/account/o/${encodeURIComponent(number)}/receipt`} className="font-semibold underline underline-offset-2">
                      receipt is ready
                    </Link>
                    {' '}for you to view, print or save now.
                  </>
                ) : null}
              </p>
            ) : (
              <p className="mt-3 text-xs text-emerald-900/60">
                Keep the order number handy — or{' '}
                <Link href={`${prefix}/register`} className="font-semibold underline underline-offset-2">
                  create an account
                </Link>{' '}
                with the same email to keep your full order history.
              </p>
            )}
            <a
              href={`${prefix}/`}
              className="mt-6 inline-block rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
            >
              Continue shopping
            </a>
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-8 text-center">
            <h1 className="text-xl font-bold text-slate-800">Order received</h1>
            <p className="mt-2 text-sm text-slate-600">
              If you just placed an order, thank you — our team will call you to confirm. No order number was found in
              this visit.
            </p>
            <a
              href={`${prefix}/`}
              className="mt-5 inline-block rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
            >
              Browse products
            </a>
          </div>
        )}

        {number && paymentState ? (
          <ShopPaymentPanel o={number} pt={pt} symbol={symbol} initial={paymentState} paymentError={perr} />
        ) : null}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
