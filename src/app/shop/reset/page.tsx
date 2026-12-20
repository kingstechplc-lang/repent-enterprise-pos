// Repent Enterprise — storefront password reset completion page (Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// The emailed link lands here with ?token=… — the token is single-use, valid
// 30 minutes, sha256-hashed at rest. Setting the new password revokes EVERY
// session of the account (the reset link resets trust everywhere). Bad or
// missing tokens get an honest "invalid or expired" state, never an oracle.
// Always noindex; robots.txt disallows this path too.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { ResetForm } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Set a new password',
  robots: { index: false, follow: true, nocache: true },
};

export default async function ShopResetPage({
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
  const token = typeof sp.token === 'string' ? sp.token : '';
  const err = typeof sp.err === 'string' ? sp.err.slice(0, 300) : null;
  const validToken = /^[a-f0-9]{64}$/.test(token);

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} />

      <main className="mx-auto w-full max-w-md flex-1 px-4 py-8">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Set a new password' }]} />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Set a new password</h1>

        {err ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {err}
          </p>
        ) : null}

        {validToken ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <ResetForm token={token} />
          </div>
        ) : (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-6 text-center shadow-sm">
            <p className="text-sm font-semibold text-slate-700">This reset link is not valid</p>
            <p className="mt-1 text-sm text-slate-500">
              The link may have expired (reset links live 30 minutes) or been used already. Request a fresh one.
            </p>
            <Link
              href={`${prefix}/recover`}
              className="mt-4 inline-block rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
            >
              Request a new link
            </Link>
          </div>
        )}
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
