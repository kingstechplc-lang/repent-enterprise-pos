// Repent Enterprise — storefront order thank-you page (e-commerce Stages 3–4).
// Developed and Powered by KINGTECH PLC.
//
// The PRG landing page for a placed order (form path) and the fetch path's
// final navigation target. HONESTY: shows ONLY the order number — no
// personal data, no items, no totals. Stage 4 adds the reservation promise
// (items are held while we confirm) and points signed-in customers at their
// history page; guests are told the number alone identifies the order. An
// order number by itself never becomes an enumeration oracle for details.
// Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { reservationTtlHours } from '@/lib/ecommerce/orders';
import { shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Order received',
  robots: { index: false, follow: true },
};

// ORD-000001 (hub) or ORD-TMA-000001 (branch device) — shape-checked only.
const NUMBER_RE = /^ORD(-[A-Z0-9]{1,8})?-\d{4,10}$/;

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
  const number = NUMBER_RE.test(raw) ? raw : null;
  const customer = await shopCustomerFromCookies(org.id).catch(() => null);

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Order received' }]} />

        {number ? (
          <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-8 text-center shadow-sm">
            <div aria-hidden="true" className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-2xl font-bold text-white">
              ✓
            </div>
            <h1 className="mt-4 text-2xl font-bold text-emerald-900 sm:text-3xl">Thank you — your order was received!</h1>
            <p className="mt-3 text-sm leading-relaxed text-emerald-900/80">
              Your order number is{' '}
              <span className="rounded-lg bg-white px-2.5 py-1 font-bold tabular-nums text-emerald-800 ring-1 ring-emerald-200">
                {number}
              </span>
            </p>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-emerald-900/70">
              Your items are <span className="font-semibold">reserved for {reservationTtlHours()} hours</span> while our
              team calls the phone number you gave to confirm the details, arrange pickup or delivery, and settle
              payment. Please keep your phone within reach.
            </p>
            {customer ? (
              <p className="mt-3 text-sm text-emerald-900/70">
                This order is in{' '}
                <Link href={`${prefix}/account`} className="font-semibold underline underline-offset-2">
                  your account history
                </Link>
                .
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
              className="mt-5 inline-block rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
            >
              Browse products
            </a>
          </div>
        )}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
