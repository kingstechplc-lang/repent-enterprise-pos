// Repent Enterprise — storefront sign-in page (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Org-scoped customer accounts: email + password → 30-day session cookie.
// Works with JavaScript off (the plain form posts urlencoded; the API answers
// with a 303 PRG + Set-Cookie). ?err= banners show honest failures; ?reset=1
// confirms a password reset; ?next= (whitelisted: checkout | cart) returns the
// customer to where they were. Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { LoginForm } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: true },
};

export default async function ShopLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) return <ComingSoon org={org} prefix={prefix} />;

  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string).slice(0, 300) : null);
  const err = str('err');
  const resetDone = sp.reset === '1';
  const accountDeleted = sp.deleted === '1';
  // Task 60 — the bell's sign-in path returns to the notifications page.
  const nextRaw = str('next');
  const next =
    nextRaw === 'checkout' || nextRaw === 'cart' || nextRaw === 'notifications' || nextRaw === 'account'
      ? nextRaw
      : null;
  const nextPath =
    next === 'checkout' ? `${prefix}/checkout`
      : next === 'cart' ? `${prefix}/cart`
      : next === 'notifications' ? `${prefix}/notifications`
      : `${prefix}/account`;

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} />

      <main className="mx-auto w-full max-w-md flex-1 px-4 py-8">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Sign in' }]} />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Sign in</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Sign in to checkout faster, keep your order history, and save delivery addresses.
        </p>

        {accountDeleted ? (
          <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            Your account has been deleted — your saved addresses and sign-ins are gone. Your past order
            records stay in our books for accounting only, with no link to an account. You can create a
            new account any time.
          </p>
        ) : null}
        {resetDone ? (
          <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            Your password was changed and all devices were signed out. Sign in with your new password.
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {err}
          </p>
        ) : null}

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <LoginForm nextPath={nextPath} nextValue={next} />
          <div className="mt-5 flex flex-col gap-1.5 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <p>
              New here?{' '}
              <Link href={`${prefix}/register`} className="font-semibold text-emerald-700 hover:text-emerald-800">
                Create an account
              </Link>
            </p>
            <p>
              Forgot your password?{' '}
              <Link href={`${prefix}/recover`} className="font-semibold text-emerald-700 hover:text-emerald-800">
                Reset it
              </Link>
            </p>
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-slate-500">
          You can also{' '}
          <Link href={`${prefix}/checkout`} className="font-medium text-emerald-700 underline underline-offset-2">
            place an order as a guest
          </Link>{' '}
          — an account is optional.
        </p>
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
