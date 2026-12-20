// Repent Enterprise — storefront registration page (e-commerce Stage 4).
// Developed and Powered by KINGSTECH PLC.
//
// Creates an org-scoped account (email identity + scrypt password) and signs
// the customer in immediately. Past GUEST orders placed with the same email
// are claimed automatically — the account starts with its full history.
// Works JS-off (plain form → 303 PRG to /shop/account). Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { RegisterForm } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Create an account',
  robots: { index: false, follow: true },
};

export default async function ShopRegisterPage({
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

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} />

      <main className="mx-auto w-full max-w-md flex-1 px-4 py-8">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Create an account' }]} />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Create your account</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Checkout faster, keep your order history, and save delivery addresses. Orders you placed as a guest with the
          same email join your history automatically.
        </p>

        {err ? (
          <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {err}
          </p>
        ) : null}

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <RegisterForm />
          <p className="mt-5 border-t border-slate-100 pt-4 text-xs text-slate-500">
            Already have an account?{' '}
            <Link href={`${prefix}/login`} className="font-semibold text-emerald-700 hover:text-emerald-800">
              Sign in
            </Link>
          </p>
        </div>

        <p className="mt-4 text-center text-xs text-slate-500">
          Your account works on this shop only — our staff accounts are entirely separate.
        </p>
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
