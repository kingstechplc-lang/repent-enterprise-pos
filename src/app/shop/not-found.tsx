// Repent Enterprise — storefront 404 (e-commerce Stage 2).
// Developed and Powered by KINGSTECH PLC.
//
// Branded not-found for unknown products/categories/slugs. The layout
// metadata still applies (robots follow the live shop state), and the
// credit footer keeps its sticky contract.
import Link from 'next/link';

export default function ShopNotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-4 py-20 text-center">
        <p className="text-5xl font-bold text-emerald-600" aria-hidden="true">404</p>
        <h1 className="mt-4 text-xl font-bold sm:text-2xl">We could not find that page</h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-600">
          The product or category you are looking for may have been removed from our online catalogue.
          Browse what we have in store instead.
        </p>
        <Link
          href="/shop"
          className="mt-6 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
        >
          Back to the shop
        </Link>
      </main>
      <footer className="mt-auto bg-[#0F1D3A] px-4 py-4 text-center text-xs text-slate-300">
        Developed and Powered by KINGSTECH PLC
      </footer>
    </div>
  );
}
