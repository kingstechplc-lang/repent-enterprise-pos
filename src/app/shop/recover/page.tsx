// Repent Enterprise — storefront password recovery page (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Requests a single-use reset email. HONEST about the platform state: when
// SMTP is not configured the page says so upfront (server-checked) and the
// API never pretends an email was sent. The response after a request never
// reveals whether the email belongs to an account. Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { smtpConfigured } from '@/lib/email';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { RecoverForm } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Reset your password',
  robots: { index: false, follow: true },
};

export default async function ShopRecoverPage({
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
  const err = typeof sp.err === 'string' ? sp.err.slice(0, 300) : null;
  const sent = sp.sent === '1';
  const emailReady = smtpConfigured();

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} />

      <main className="mx-auto w-full max-w-md flex-1 px-4 py-8">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Reset your password' }]} />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Reset your password</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Enter the email you signed up with and we will send a reset link. The link works once and expires after 30
          minutes.
        </p>

        {!emailReady ? (
          <p role="note" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800">
            Password reset emails are not available on this shop yet — email delivery is not configured. Please call
            or visit the shop and we will help you in person. You can keep using your current password in the meantime.
          </p>
        ) : null}

        {sent ? (
          <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            If that email belongs to an account on this shop, a reset link is on its way. It expires in 30 minutes.
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {err}
          </p>
        ) : null}

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          {emailReady ? (
            <RecoverForm />
          ) : (
            <p className="text-sm text-slate-600">
              Reset emails are switched off until email delivery is configured —{' '}
              <Link href={`${prefix}/login`} className="font-semibold text-emerald-700 underline underline-offset-2">
                back to sign in
              </Link>
              .
            </p>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-slate-500">
          Remembered it?{' '}
          <Link href={`${prefix}/login`} className="font-medium text-emerald-700 underline underline-offset-2">
            Back to sign in
          </Link>
        </p>
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
