'use client';
// Repent Enterprise — storefront client islands (e-commerce Stage 2 + Stage 3).
// Developed and Powered by KINGTECH PLC.
//
// Deliberately the ONLY client-side JavaScript in the public storefront. Every
// island renders a PLAIN form (also present in the no-JS HTML) so the
// storefront keeps working with JavaScript disabled; hydration upgrades the
// same markup in place.
//   - ProductGallery (Stage 2): main image + thumbnail switcher for
//     multi-image products (keyboard accessible, degrades to the cover
//     without JS — the server always renders the first image).
//   - SortSelect (Stage 2): auto-submitting <select> for catalogue ordering;
//     its GET form still works without JS.
//   - AddToCartForm / CartLineForms / PlaceOrderForm (Stage 3): plain POST
//     forms to the public cart/order APIs. Without JS the API answers with a
//     303 PRG redirect (customer lands on the cart / thank-you page); with JS
//     the fetch path takes over — JSON in, router.refresh() re-renders the
//     server components (badge + totals), no full-page navigation.
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';

export function ProductGallery({ images, name }: { images: string[]; name: string }) {
  const [active, setActive] = useState(0);
  const list = images.filter(Boolean);
  const current = list[active] ?? list[0] ?? null;

  return (
    <div>
      <div className="aspect-square w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
        {current ? (
          <img
            src={current}
            alt={name}
            className="h-full w-full object-cover"
            {...(list.length > 1 ? {} : { loading: 'lazy' as const })}
          />
        ) : (
          <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-6xl font-bold text-slate-300">
            {name.slice(0, 1).toUpperCase()}
          </div>
        )}
      </div>

      {list.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Product images">
          {list.map((src, i) => (
            <button
              key={`${src}-${i}`}
              type="button"
              onClick={() => setActive(i)}
              aria-label={`Show image ${i + 1} of ${list.length}`}
              aria-current={i === active}
              className={`h-16 w-16 flex-shrink-0 overflow-hidden rounded-lg border-2 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
                i === active ? 'border-emerald-500' : 'border-slate-200 hover:border-emerald-300'
              }`}
            >
              <img src={src} alt="" className="h-full w-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SortSelect({
  value,
  hidden,
  action,
}: {
  value: string;
  hidden: Record<string, string | undefined>;
  action: string;
}) {
  return (
    <form
      method="get"
      action={action}
      className="flex items-center gap-2"
      aria-label="Sort products"
    >
      {Object.entries(hidden).map(([k, v]) =>
        v ? <input key={k} type="hidden" name={k} value={v} /> : null
      )}
      <label htmlFor="sort" className="sr-only">Sort products</label>
      <select
        id="sort"
        name="sort"
        defaultValue={value}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-emerald-500 focus:outline-none"
      >
        <option value="featured">Featured</option>
        <option value="name">Name A–Z</option>
        <option value="price-asc">Price: low → high</option>
        <option value="price-desc">Price: high → low</option>
      </select>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Stage 3 — cart + order placement
// ---------------------------------------------------------------------------

type CartSummary = { itemCount: number; itemsTotal: number; unavailableCount: number };

async function postCart(body: Record<string, string>): Promise<CartSummary> {
  const res = await fetch('/api/public/shop/cart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error?.message ?? 'Could not update your cart. Please try again.');
  }
  return json.data.cart as CartSummary;
}

/** PDP add-to-cart: qty stepper + Add button. Plain form under the hood —
 *  with JS off it posts and lands on the cart page (PRG). */
export function AddToCartForm({ slug, inStock }: { slug: string; inStock: boolean }) {
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  if (!inStock) {
    return (
      <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
        Out of stock — call to order and we can tell you when it returns.
      </p>
    );
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postCart({ action: 'add', slug, quantity: String(qty) });
      setDone(true);
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? 'Could not add to cart. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <form
        method="post"
        action="/api/public/shop/cart"
        onSubmit={onSubmit}
        className="flex flex-wrap items-center gap-3"
        aria-label="Add to cart"
      >
        <input type="hidden" name="action" value="add" />
        <input type="hidden" name="slug" value={slug} />
        <div className="flex items-center rounded-lg border border-slate-300 bg-white">
          <button
            type="button"
            aria-label="Decrease quantity"
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            className="px-3 py-2 text-lg font-semibold text-slate-600 transition hover:text-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
          >
            −
          </button>
          <label htmlFor={`qty-${slug}`} className="sr-only">Quantity</label>
          <input
            id={`qty-${slug}`}
            name="quantity"
            type="number"
            min={1}
            max={999}
            value={qty}
            onChange={(e) => setQty(Math.min(999, Math.max(1, Math.floor(Number(e.target.value)) || 1)))}
            className="w-14 border-x border-slate-200 py-2 text-center tabular-nums focus:outline-none"
            aria-live="polite"
          />
          <button
            type="button"
            aria-label="Increase quantity"
            onClick={() => setQty((q) => Math.min(999, q + 1))}
            className="px-3 py-2 text-lg font-semibold text-slate-600 transition hover:text-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
          >
            +
          </button>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Adding…' : done ? 'Added — view cart' : 'Add to cart'}
        </button>
      </form>
      {done && !error ? (
        <p className="mt-2 text-sm font-medium text-emerald-700" role="status">
          Added to your cart.{' '}
          <a href="/shop/cart" className="font-semibold underline underline-offset-2">View cart →</a>
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm font-medium text-rose-700" role="alert">{error}</p>
      ) : null}
    </div>
  );
}

/** Cart line controls: quantity update + remove. Plain forms (PRG without JS);
 *  with JS, fetch + router.refresh() re-renders the server-side totals. */
export function CartLineForms({ slug, quantity }: { slug: string; quantity: number }) {
  const [qty, setQty] = useState(quantity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function submit(e: React.FormEvent<HTMLFormElement>, body: Record<string, string>, fallback: string) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postCart(body);
      router.refresh();
    } catch (err: any) {
      setError(err?.message ?? fallback);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form
        method="post"
        action="/api/public/shop/cart"
        onSubmit={(e) => submit(e, { action: 'update', slug, quantity: String(qty) }, 'Could not update the quantity.')}
        className="flex items-center gap-1.5"
        aria-label="Update quantity"
      >
        <input type="hidden" name="action" value="update" />
        <input type="hidden" name="slug" value={slug} />
        <label htmlFor={`cart-qty-${slug}`} className="sr-only">Quantity</label>
        <input
          id={`cart-qty-${slug}`}
          name="quantity"
          type="number"
          min={0}
          max={999}
          value={qty}
          onChange={(e) => setQty(Math.min(999, Math.max(0, Math.floor(Number(e.target.value)) || 0)))}
          className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-center text-sm tabular-nums focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-emerald-400 hover:text-emerald-800 disabled:opacity-60"
        >
          Update
        </button>
      </form>
      <form
        method="post"
        action="/api/public/shop/cart"
        onSubmit={(e) => submit(e, { action: 'remove', slug }, 'Could not remove the item.')}
        aria-label="Remove item"
      >
        <input type="hidden" name="action" value="remove" />
        <input type="hidden" name="slug" value={slug} />
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60"
        >
          Remove
        </button>
      </form>
      {error ? <p className="w-full text-xs font-medium text-rose-700" role="alert">{error}</p> : null}
    </div>
  );
}

/** Checkout form: contact + fulfilment. A plain urlencoded POST (PRG to the
 *  thank-you page without JS); with JS, fetch → inline errors or navigate. */
export function PlaceOrderForm({
  prefix,
  symbol,
  itemsTotalLabel,
}: {
  prefix: string;
  symbol: string;
  itemsTotalLabel: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fulfilment, setFulfilment] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    const payload: Record<string, string> = {};
    for (const [k, v] of data.entries()) if (typeof v === 'string') payload[k] = v;
    try {
      const res = await fetch('/api/public/shop/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: payload.customerName ?? '',
          customerPhone: payload.customerPhone ?? '',
          customerEmail: payload.customerEmail || null,
          fulfilment: payload.fulfilment,
          address: payload.address || null,
          note: payload.note || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? 'Could not place your order. Please try again.');
      }
      window.location.assign(`${prefix}/thanks?o=${encodeURIComponent(json.data.order.number)}`);
    } catch (err: any) {
      setError(err?.message ?? 'Could not place your order. Please try again.');
      setBusy(false);
    }
  }

  return (
    <form
      method="post"
      action="/api/public/shop/orders"
      onSubmit={onSubmit}
      className="space-y-5"
      aria-label="Place your order"
    >
      <div>
        <label htmlFor="customerName" className="block text-sm font-semibold text-slate-700">
          Full name <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <input
          id="customerName"
          name="customerName"
          type="text"
          required
          minLength={2}
          maxLength={120}
          autoComplete="name"
          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
      </div>

      <div>
        <label htmlFor="customerPhone" className="block text-sm font-semibold text-slate-700">
          Phone number <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <input
          id="customerPhone"
          name="customerPhone"
          type="tel"
          required
          inputMode="tel"
          autoComplete="tel"
          placeholder="e.g. 024 000 0000"
          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
        <p className="mt-1 text-xs text-slate-500">We call this number to confirm your order.</p>
      </div>

      <div>
        <label htmlFor="customerEmail" className="block text-sm font-semibold text-slate-700">
          Email <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <input
          id="customerEmail"
          name="customerEmail"
          type="email"
          autoComplete="email"
          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
      </div>

      <fieldset>
        <legend className="text-sm font-semibold text-slate-700">How would you like to get your order?</legend>
        <div className="mt-2 space-y-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50">
            <input
              type="radio"
              name="fulfilment"
              value="PICKUP"
              checked={fulfilment === 'PICKUP'}
              onChange={() => setFulfilment('PICKUP')}
              className="mt-0.5 accent-emerald-600"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-800">Pick up in shop</span>
              <span className="block text-xs text-slate-500">We confirm by phone; you collect at our shop.</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50">
            <input
              type="radio"
              name="fulfilment"
              value="DELIVERY"
              checked={fulfilment === 'DELIVERY'}
              onChange={() => setFulfilment('DELIVERY')}
              className="mt-0.5 accent-emerald-600"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-800">Delivery</span>
              <span className="block text-xs text-slate-500">
                Delivery fees are quoted when we confirm your order by phone.
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      <div>
        <label htmlFor="address" className="block text-sm font-semibold text-slate-700">
          Delivery address{' '}
          <span className="font-normal text-slate-400">
            ({fulfilment === 'DELIVERY' ? 'required for delivery' : 'only needed for delivery'})
          </span>
        </label>
        <textarea
          id="address"
          name="address"
          rows={3}
          maxLength={500}
          required={fulfilment === 'DELIVERY' ? true : undefined}
          placeholder={fulfilment === 'DELIVERY' ? 'House number, street, area, town…' : undefined}
          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
        {fulfilment === 'DELIVERY' ? (
          <p className="mt-1 text-xs text-slate-500">A full address lets us quote the delivery fee accurately.</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="note" className="block text-sm font-semibold text-slate-700">
          Order notes <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <textarea
          id="note"
          name="note"
          rows={2}
          maxLength={500}
          placeholder="Anything we should know…"
          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 rounded-xl bg-[#0F1D3A] p-4 text-white">
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-300">Items total ({symbol})</span>
          <span className="font-bold tabular-nums">{itemsTotalLabel}</span>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="mt-2 rounded-lg bg-emerald-500 px-6 py-3 text-sm font-bold text-[#0F1D3A] transition hover:bg-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Placing your order…' : `Place order — ${itemsTotalLabel}`}
        </button>
        <p className="text-center text-xs text-slate-300">
          No online payment yet — our team calls you to confirm your order before it is prepared.
        </p>
      </div>
    </form>
  );
}
