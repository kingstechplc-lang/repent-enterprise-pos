'use client';
// Repent Enterprise — storefront client islands (e-commerce Stages 2–4).
// Developed and Powered by KINGTECH PLC.
//
// Deliberately the ONLY client-side JavaScript in the public storefront. Every
// island renders a PLAIN form (also present in the no-JS HTML) so the
// storefront keeps working with JavaScript disabled; hydration upgrades the
// same markup in place.
//   - ProductGallery (Stage 2): main image + thumbnail switcher.
//   - SortSelect (Stage 2): auto-submitting <select> for catalogue ordering.
//   - AddToCartForm / CartLineForms (Stage 3): plain POST forms to the cart
//     API; without JS the API answers with a 303 PRG redirect.
//   - PlaceOrderForm (Stage 3 → 6): checkout with pickup-branch selection,
//     saved-address selection, signed-in prefill, honest reservation copy and
//     Stage 6 delivery-zone choice (radio cards with the live fee + total;
//     the server re-validates the zone and snapshots the rate).
//   - ShopPaymentPanel (Stage 5): online payment (hosted Paystack checkout)
//     from the thank-you page or the account order detail — plain form under
//     the hood; with JS it also polls the payment status while it is live.
//   - LoginForm / RegisterForm / RecoverForm / ResetForm (Stage 4): account
//     forms posting to the public auth API — plain forms under the hood.
// With JS the fetch path takes over (JSON in, inline errors or navigation);
// without JS the same endpoints answer with 303 PRG + Set-Cookie.
import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatMoney } from '@/lib/money';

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

// ---------------------------------------------------------------------------
// Stage 4 — checkout (reservation + COD) & account forms
// ---------------------------------------------------------------------------

export type CheckoutBranch = { id: string; name: string };
export type CheckoutAddress = { id: string; label: string; address: string; recipientName: string; phone: string };
export type CheckoutZone = { id: string; name: string; areas: string; fee: number; etaText: string | null };

/** Checkout form: contact + fulfilment + (Stage 4) pickup branch, saved
 *  addresses, signed-in prefill. A plain urlencoded POST (PRG to the
 *  thank-you page without JS); with JS, fetch → inline errors or navigate.
 *  Stage 5/Task 47: the payment choice is ALWAYS rendered — "pay online
 *  now" vs "on collection/delivery". When the Paystack gateway is not yet
 *  configured the online card is visibly DISABLED with an honest "being
 *  set up" note (never a dead click; the server 503 stays the real gate)
 *  and arms itself the moment keys exist. The thank-you URL carries the
 *  one-time payment token (?pt=) for online orders.
 *  Stage 6: when the org has active delivery zones, delivery orders pick
 *  their area (radio cards with the fee + ETA) and the summary shows the
 *  live fee + total. The server re-validates the zone and snapshots the
 *  rate — the preview here is convenience, never the truth. With no zones
 *  the pre-Stage-6 "fee quoted on the call" copy stays. */
export function PlaceOrderForm({
  prefix,
  symbol,
  itemsTotalLabel,
  itemsTotalMinor,
  account,
  branches,
  zones,
  addresses,
  reservationHours,
  onlinePayments,
}: {
  prefix: string;
  symbol: string;
  itemsTotalLabel: string;
  itemsTotalMinor: number;
  account: { name: string; email: string; phone: string | null } | null;
  branches: CheckoutBranch[];
  zones: CheckoutZone[];
  addresses: CheckoutAddress[];
  reservationHours: number;
  onlinePayments: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fulfilment, setFulfilment] = useState<'PICKUP' | 'DELIVERY'>(branches.length > 0 ? 'PICKUP' : 'DELIVERY');
  const [addressChoice, setAddressChoice] = useState<string>(addresses.length > 0 ? addresses[0].id : 'new');
  const [zoneId, setZoneId] = useState<string>(zones[0]?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<'COD' | 'PAYSTACK'>('COD');

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    const payload: Record<string, string> = {};
    for (const [k, v] of data.entries()) if (typeof v === 'string') payload[k] = v;
    if (fulfilment === 'PICKUP') {
      delete payload.address;
      delete payload.addressId;
      delete payload.zoneId;
    } else {
      delete payload.branchId;
      if (addressChoice !== 'new') delete payload.address;
      else delete payload.addressId;
      if (!account) delete payload.saveAddress;
    }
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
          addressId: payload.addressId || null,
          branchId: payload.branchId || null,
          zoneId: fulfilment === 'DELIVERY' && zones.length > 0 ? payload.zoneId || zoneId || null : null,
          saveAddress: payload.saveAddress === 'on' ? '1' : (payload.saveAddress ?? null),
          note: payload.note || null,
          paymentMethod,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? 'Could not place your order. Please try again.');
      }
      const thanks = new URL(`${prefix}/thanks`, window.location.origin);
      thanks.searchParams.set('o', String(json.data.order.number));
      if (json.data.order.paymentToken) thanks.searchParams.set('pt', String(json.data.order.paymentToken));
      window.location.assign(thanks.toString());
    } catch (err: any) {
      setError(err?.message ?? 'Could not place your order. Please try again.');
      setBusy(false);
    }
  }

  const inputCls = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none';

  // Stage 6: the live delivery-fee preview (convenience only — the server
  // re-validates the zone and snapshots its rate at placement).
  const selectedZone =
    fulfilment === 'DELIVERY' && zones.length > 0 ? zones.find((z) => z.id === zoneId) ?? null : null;
  const totalLabel = selectedZone ? formatMoney(itemsTotalMinor + selectedZone.fee, symbol) : itemsTotalLabel;

  return (
    <form
      method="post"
      action="/api/public/shop/orders"
      onSubmit={onSubmit}
      className="space-y-5"
      aria-label="Place your order"
    >
      {account ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          Ordering as <span className="font-semibold">{account.email}</span> — your details are prefilled from your
          account and the order joins your history.
        </p>
      ) : null}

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
          defaultValue={account?.name ?? ''}
          className={inputCls}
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
          defaultValue={account?.phone ?? ''}
          className={inputCls}
        />
        <p className="mt-1 text-xs text-slate-500">We call this number to confirm your order.</p>
      </div>

      {account ? (
        <>
          <input type="hidden" name="customerEmail" value={account.email} />
          <p className="text-xs text-slate-500">
            Confirmation emails go to your account email (<span className="font-medium text-slate-700">{account.email}</span>).
          </p>
        </>
      ) : (
        <div>
          <label htmlFor="customerEmail" className="block text-sm font-semibold text-slate-700">
            Email <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input
            id="customerEmail"
            name="customerEmail"
            type="email"
            autoComplete="email"
            className={inputCls}
          />
        </div>
      )}

      <fieldset>
        <legend className="text-sm font-semibold text-slate-700">How would you like to get your order?</legend>
        <div className="mt-2 space-y-2">
          {branches.length > 0 ? (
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
                <span className="block text-xs text-slate-500">Collect at your chosen shop — we confirm by phone.</span>
              </span>
            </label>
          ) : (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Pickup is not available right now — delivery only.
            </p>
          )}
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
                {zones.length > 0
                  ? 'Choose your delivery area below — the fee is added to your order.'
                  : 'Delivery fees are quoted when we confirm your order by phone.'}
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      {fulfilment === 'PICKUP' && branches.length > 0 ? (
        <div>
          <label htmlFor="branchId" className="block text-sm font-semibold text-slate-700">
            Collect from <span className="text-rose-600" aria-hidden>*</span>
          </label>
          <select
            id="branchId"
            name="branchId"
            required
            defaultValue={branches[0]?.id}
            className={inputCls}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            Your items are reserved at that shop while we confirm your order.
          </p>
        </div>
      ) : null}

      {fulfilment === 'DELIVERY' ? (
        <div>
          <label htmlFor="address" className="block text-sm font-semibold text-slate-700">
            Delivery address{' '}
            <span className="font-normal text-slate-400">(required for delivery)</span>
          </label>
          {addresses.length > 0 ? (
            <div className="mt-2 space-y-2">
              {addresses.map((a) => (
                <label
                  key={a.id}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50"
                >
                  <input
                    type="radio"
                    name="addressChoice"
                    value={a.id}
                    checked={addressChoice === a.id}
                    onChange={() => setAddressChoice(a.id)}
                    className="mt-0.5 accent-emerald-600"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-800">{a.label}</span>
                    <span className="block text-xs text-slate-500">{a.address}</span>
                    <span className="block text-[11px] text-slate-400">{a.recipientName} · {a.phone}</span>
                  </span>
                </label>
              ))}
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50">
                <input
                  type="radio"
                  name="addressChoice"
                  value="new"
                  checked={addressChoice === 'new'}
                  onChange={() => setAddressChoice('new')}
                  className="mt-0.5 accent-emerald-600"
                />
                <span className="block text-sm font-semibold text-slate-800">Use a different address</span>
              </label>
              {addressChoice === 'new' ? (
                <textarea
                  id="address"
                  name="address"
                  rows={3}
                  maxLength={500}
                  required
                  placeholder="House number, street, area, town…"
                  className={inputCls}
                />
              ) : (
                <input type="hidden" name="addressId" value={addressChoice} />
              )}
            </div>
          ) : (
            <textarea
              id="address"
              name="address"
              rows={3}
              maxLength={500}
              required
              placeholder="House number, street, area, town…"
              className={inputCls}
            />
          )}
          <p className="mt-1 text-xs text-slate-500">
            {zones.length > 0
              ? 'A full address helps our driver reach you on delivery day.'
              : 'A full address lets us quote the delivery fee accurately.'}
          </p>
          {account && addressChoice === 'new' ? (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
              <input type="checkbox" name="saveAddress" className="accent-emerald-600" />
              Save this address to my account for next time
            </label>
          ) : null}
        </div>
      ) : null}

      {fulfilment === 'DELIVERY' && zones.length > 0 ? (
        <fieldset>
          <legend className="text-sm font-semibold text-slate-700">
            Delivery area <span className="text-rose-600" aria-hidden>*</span>
          </legend>
          <p className="mt-1 text-xs text-slate-500">
            Pick the area you are in — its delivery fee is added to your order and confirmed on our call.
          </p>
          <div className="mt-2 space-y-2">
            {zones.map((z) => (
              <label
                key={z.id}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50"
              >
                <input
                  type="radio"
                  name="zoneId"
                  value={z.id}
                  checked={zoneId === z.id}
                  onChange={() => setZoneId(z.id)}
                  className="mt-0.5 accent-emerald-600"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-sm font-semibold text-slate-800">{z.name}</span>
                    <span className="text-sm font-bold tabular-nums text-emerald-700">
                      {z.fee > 0 ? formatMoney(z.fee, symbol) : 'Free'}
                    </span>
                  </span>
                  {z.etaText ? (
                    <span className="block text-xs text-slate-500">{z.etaText}</span>
                  ) : null}
                  {z.areas ? (
                    <span className="block text-[11px] leading-relaxed text-slate-400">{z.areas}</span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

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
          className={inputCls}
        />
      </div>

      <fieldset>
        <legend className="text-sm font-semibold text-slate-700">How would you like to pay?</legend>
        <div className="mt-2 space-y-2">
          <label
            className={`flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition ${
              onlinePayments
                ? 'cursor-pointer has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50'
                : 'cursor-not-allowed opacity-60'
            }`}
          >
            <input
              type="radio"
              name="paymentMethod"
              value="PAYSTACK"
              disabled={!onlinePayments}
              checked={onlinePayments && paymentMethod === 'PAYSTACK'}
              onChange={() => onlinePayments && setPaymentMethod('PAYSTACK')}
              className="mt-0.5 accent-emerald-600"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-800">
                Pay online now{onlinePayments ? '' : ' — coming soon'}
              </span>
              <span className="block text-xs text-slate-500">
                {onlinePayments
                  ? "Card or Mobile Money on Paystack's secure page — your order confirms itself the moment payment verifies."
                  : 'Online payment is still being set up — please choose pay on collection or delivery below for now.'}
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 transition has-[:checked]:border-emerald-500 has-[:checked]:bg-emerald-50/50">
            <input
              type="radio"
              name="paymentMethod"
              value="COD"
              checked={paymentMethod === 'COD'}
              onChange={() => setPaymentMethod('COD')}
              className="mt-0.5 accent-emerald-600"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-800">Pay when you collect or on delivery</span>
              <span className="block text-xs text-slate-500">We settle with you in person — our team confirms on the call.</span>
            </span>
          </label>
        </div>
        {!onlinePayments ? (
          <p className="mt-2 text-xs text-slate-500">Online payment appears here automatically as soon as it is switched on.</p>
        ) : null}
      </fieldset>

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
        {selectedZone ? (
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-300">Delivery — {selectedZone.name}</span>
            <span className="font-bold tabular-nums">{selectedZone.fee > 0 ? formatMoney(selectedZone.fee, symbol) : 'Free'}</span>
          </div>
        ) : null}
        {selectedZone ? (
          <div className="flex items-center justify-between border-t border-white/15 pt-2 text-sm font-bold">
            <span>Total ({symbol})</span>
            <span className="tabular-nums text-emerald-400">{totalLabel}</span>
          </div>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className="mt-2 rounded-lg bg-emerald-500 px-6 py-3 text-sm font-bold text-[#0F1D3A] transition hover:bg-emerald-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Placing your order…' : `Place order — ${totalLabel}`}
        </button>
        <p className="text-center text-xs text-slate-300">
          {onlinePayments && paymentMethod === 'PAYSTACK'
            ? `Placing reserves your items for ${reservationHours} hours. You will complete payment on Paystack's secure page next — the order confirms itself automatically once your payment verifies.`
            : `Placing reserves your items for ${reservationHours} hours while we confirm${onlinePayments ? ' — you can also pay online from the confirmation page' : ''}. Payment is settled when you collect or on delivery.`}
        </p>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Stage 5 — online payment panel (thank-you page + account order detail)
// ---------------------------------------------------------------------------

export type ShopPaymentState = {
  order: { number: string; status: string; paymentStatus: string; paymentMethod: string; fulfilment: string; itemsTotal: number; deliveryFee: number; total: number };
  attempt: { status: string; failureReason: string | null; expiresAt: string; amount: number; authorizationUrl: string | null } | null;
  liveAttempt: boolean;
  canPay: boolean;
  onlineEnabled: boolean;
};

/**
 * The customer-facing payment panel for an online order: pay now (hosted
 * Paystack page), wait for an in-flight payment, retry after a failure, or
 * celebrate a verified payment. Plain-form fallback (JS off) posts to the
 * public payment API, which 303-redirects straight to Paystack's page; with
 * JS it fetches and navigates, and polls the status while a payment is live.
 * The server already verified once on render (payref return) — the island
 * just keeps it fresh.
 */
export function ShopPaymentPanel({
  o,
  pt,
  symbol,
  initial,
  paymentError,
}: {
  o: string;
  pt: string | null;
  symbol: string;
  initial: ShopPaymentState;
  paymentError?: string | null;
}) {
  const [state, setState] = useState<ShopPaymentState>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(paymentError ?? null);

  const paid = state.order.paymentStatus === 'PAID';
  const live = !!state.attempt && (state.attempt.status === 'pending' || state.attempt.status === 'processing');
  const terminalFailure =
    !!state.attempt && (state.attempt.status === 'failed' || state.attempt.status === 'cancelled' || state.attempt.status === 'expired');

  // Poll while a payment is live or still payable (the server throttles real
  // Paystack verifications to one per 5s per attempt).
  useEffect(() => {
    if (paid || state.order.status === 'CANCELLED' || state.order.status === 'COMPLETED') return;
    if (!live && !state.canPay && !terminalFailure) return;
    let stop = false;
    const tick = async () => {
      try {
        const qs = new URLSearchParams({ o });
        if (pt) qs.set('pt', pt);
        const res = await fetch(`/api/public/shop/payment?${qs.toString()}`, { headers: { Accept: 'application/json' } });
        const json = await res.json().catch(() => null);
        if (!stop && res.ok && json?.ok) setState(json.data as ShopPaymentState);
      } catch { /* transient network error — next tick retries */ }
    };
    const timer = setInterval(tick, live ? 6000 : 15000);
    return () => { stop = true; clearInterval(timer); };
  }, [paid, live, state.canPay, state.order.status, o, pt, terminalFailure]);

  async function startPayment(e?: React.FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/public/shop/payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pt ? { o, pt } : { o }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? 'Could not start the payment. Please try again.');
      }
      window.location.assign(String(json.data.authorizationUrl));
    } catch (err: any) {
      setError(err?.message ?? 'Could not start the payment. Please try again.');
      setBusy(false);
    }
  }

  const btnCls = 'rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60';

  return (
    <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm" aria-live="polite">
      {paid ? (
        <>
          <div aria-hidden className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500 text-xl font-bold text-white">✓</div>
          <h2 className="mt-3 text-lg font-bold text-emerald-900">Payment received — thank you!</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Your payment of <span className="font-bold">{formatMoney(state.order.total, symbol)}</span> verified
            successfully and your order <span className="font-semibold tabular-nums">{state.order.number}</span> is
            confirmed. Our team will prepare it and call you to arrange{' '}
            {state.order.fulfilment === 'DELIVERY' ? 'delivery' : 'pickup'}.
          </p>
        </>
      ) : state.order.status === 'CANCELLED' ? (
        <>
          <h2 className="text-lg font-bold text-slate-800">This order was cancelled</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Online payment is closed for it. Place a new order if you still want the items — or call us and we will help.
          </p>
        </>
      ) : live ? (
        <>
          <div aria-hidden className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-emerald-200 border-t-emerald-600" />
          <h2 className="mt-3 text-lg font-bold text-slate-800">Waiting for your payment…</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Complete the payment of <span className="font-bold">{formatMoney(state.order.total, symbol)}</span> on
            Paystack's secure page. This page updates automatically — keep it open.
          </p>
          {state.attempt?.authorizationUrl ? (
            <a href={state.attempt.authorizationUrl} className={`mt-4 inline-block ${btnCls}`}>
              Back to the payment page
            </a>
          ) : null}
        </>
      ) : (
        <>
          <h2 className="text-lg font-bold text-slate-800">
            {terminalFailure ? 'The payment did not go through' : 'Pay online to confirm your order'}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Amount due:{' '}
            <span className="font-bold">{formatMoney(state.order.total, symbol)}</span> — card or Mobile Money on
            Paystack's secure page. Your order confirms itself the moment the payment verifies.
          </p>
          {terminalFailure && state.attempt?.failureReason ? (
            <p className="mx-auto mt-2 max-w-md text-xs text-rose-700">{state.attempt.failureReason}</p>
          ) : null}
          <form method="post" action="/api/public/shop/payment" onSubmit={startPayment} className="mt-4">
            <input type="hidden" name="o" value={o} />
            {pt ? <input type="hidden" name="pt" value={pt} /> : null}
            <button type="submit" disabled={busy || !state.canPay} className={btnCls}>
              {busy ? 'Opening Paystack…' : terminalFailure ? 'Try paying again' : `Pay ${formatMoney(state.order.total, symbol)} online`}
            </button>
          </form>
          <p className="mt-2 text-xs text-slate-500">
            Prefer to pay in person? No problem — our team will settle with you on{' '}
            {state.order.fulfilment === 'DELIVERY' ? 'delivery' : 'collection'} when we call to confirm.
          </p>
        </>
      )}
      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stage 4 — account forms (plain forms + fetch upgrade)
// ---------------------------------------------------------------------------

type AuthResponse = { ok: boolean; data?: any; error?: { message?: string } };

async function postAuth(url: string, body: Record<string, string>): Promise<AuthResponse> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error?.message ?? 'Something went wrong. Please try again.');
  }
  return json;
}

const authInputCls = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none';

function AuthError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
      {error}
    </p>
  );
}

export function LoginForm({ nextPath, nextValue }: { nextPath: string; nextValue: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    try {
      await postAuth('/api/public/shop/auth/login', {
        email: String(data.get('email') ?? ''),
        password: String(data.get('password') ?? ''),
      });
      window.location.assign(nextPath);
    } catch (err: any) {
      setError(err?.message ?? 'Could not sign you in.');
      setBusy(false);
    }
  }

  return (
    <form method="post" action="/api/public/shop/auth/login" onSubmit={onSubmit} className="space-y-4" aria-label="Sign in">
      {/* Whitelisted by the API: account | checkout | cart — keeps the JS-off
          PRG returning to the page the customer came from. */}
      {nextValue ? <input type="hidden" name="next" value={nextValue} /> : null}
      <div>
        <label htmlFor="login-email" className="block text-sm font-semibold text-slate-700">Email</label>
        <input id="login-email" name="email" type="email" required autoComplete="email" className={authInputCls} />
      </div>
      <div>
        <label htmlFor="login-password" className="block text-sm font-semibold text-slate-700">Password</label>
        <input
          id="login-password" name="password" type="password" required autoComplete="current-password"
          className={authInputCls}
        />
      </div>
      <AuthError error={error} />
      <button
        type="submit" disabled={busy}
        className="w-full rounded-lg bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

export function RegisterForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    const password = String(data.get('password') ?? '');
    const confirm = String(data.get('confirmPassword') ?? '');
    if (password !== confirm) {
      setError('The two passwords do not match.');
      setBusy(false);
      return;
    }
    try {
      await postAuth('/api/public/shop/auth/register', {
        name: String(data.get('name') ?? ''),
        email: String(data.get('email') ?? ''),
        phone: String(data.get('phone') ?? ''),
        password,
      });
      window.location.assign('/shop/account');
    } catch (err: any) {
      setError(err?.message ?? 'Could not create your account.');
      setBusy(false);
    }
  }

  return (
    <form method="post" action="/api/public/shop/auth/register" onSubmit={onSubmit} className="space-y-4" aria-label="Create an account">
      <div>
        <label htmlFor="reg-name" className="block text-sm font-semibold text-slate-700">
          Full name <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <input id="reg-name" name="name" type="text" required minLength={2} maxLength={120} autoComplete="name" className={authInputCls} />
      </div>
      <div>
        <label htmlFor="reg-email" className="block text-sm font-semibold text-slate-700">
          Email <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <input id="reg-email" name="email" type="email" required autoComplete="email" className={authInputCls} />
        <p className="mt-1 text-xs text-slate-500">This is the email you sign in with and receive order updates on.</p>
      </div>
      <div>
        <label htmlFor="reg-phone" className="block text-sm font-semibold text-slate-700">
          Phone <span className="font-normal text-slate-400">(optional — speeds up checkout)</span>
        </label>
        <input id="reg-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={40} className={authInputCls} />
      </div>
      <div>
        <label htmlFor="reg-password" className="block text-sm font-semibold text-slate-700">
          Password <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <input id="reg-password" name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={authInputCls} />
        <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>
      </div>
      <div>
        <label htmlFor="reg-confirm" className="block text-sm font-semibold text-slate-700">
          Confirm password <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <input id="reg-confirm" name="confirmPassword" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={authInputCls} />
      </div>
      <AuthError error={error} />
      <button
        type="submit" disabled={busy}
        className="w-full rounded-lg bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Creating your account…' : 'Create account'}
      </button>
    </form>
  );
}

export function RecoverForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSent(null);
    const data = new FormData(e.currentTarget);
    try {
      const res = await postAuth('/api/public/shop/auth/recover', {
        email: String(data.get('email') ?? ''),
      });
      setSent(res?.data?.message ?? 'If that email belongs to an account on this shop, a password reset link has been sent.');
    } catch (err: any) {
      setError(err?.message ?? 'Could not send the reset email.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form method="post" action="/api/public/shop/auth/recover" onSubmit={onSubmit} className="space-y-4" aria-label="Recover your password">
      <div>
        <label htmlFor="rec-email" className="block text-sm font-semibold text-slate-700">Email</label>
        <input id="rec-email" name="email" type="email" required autoComplete="email" className={authInputCls} />
      </div>
      <AuthError error={error} />
      {sent ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {sent}
        </p>
      ) : null}
      <button
        type="submit" disabled={busy}
        className="w-full rounded-lg bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Sending…' : 'Send reset link'}
      </button>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    const password = String(data.get('password') ?? '');
    const confirm = String(data.get('confirmPassword') ?? '');
    if (password !== confirm) {
      setError('The two passwords do not match.');
      setBusy(false);
      return;
    }
    try {
      await postAuth('/api/public/shop/auth/reset', { token, password });
      window.location.assign('/shop/login?reset=1');
    } catch (err: any) {
      setError(err?.message ?? 'Could not reset your password.');
      setBusy(false);
    }
  }

  return (
    <form method="post" action="/api/public/shop/auth/reset" onSubmit={onSubmit} className="space-y-4" aria-label="Set a new password">
      <input type="hidden" name="token" value={token} />
      <div>
        <label htmlFor="new-password" className="block text-sm font-semibold text-slate-700">New password</label>
        <input id="new-password" name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={authInputCls} />
        <p className="mt-1 text-xs text-slate-500">At least 8 characters. All your signed-in devices will be signed out.</p>
      </div>
      <div>
        <label htmlFor="confirm-password" className="block text-sm font-semibold text-slate-700">Confirm new password</label>
        <input id="confirm-password" name="confirmPassword" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={authInputCls} />
      </div>
      <AuthError error={error} />
      <button
        type="submit" disabled={busy}
        className="w-full rounded-lg bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Saving…' : 'Set new password'}
      </button>
    </form>
  );
}
