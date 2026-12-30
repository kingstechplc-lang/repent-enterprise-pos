'use client';
// Repent Enterprise — storefront client islands (e-commerce Stages 2–4).
// Developed and Powered by KINGSTECH PLC.
//
// ONE of the two client-side JavaScript files in the public storefront (the
// other — the Stage 8+ Jumia-level experience islands — is shop/client-ui.tsx).
// Every island here renders a PLAIN form (also present in the no-JS HTML) so
// the storefront keeps working with JavaScript disabled; hydration upgrades
// the same markup in place.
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
//
// Stage 8+ (storefront UI upgrade): the shared cart post + the CART_CHANGED
// window event live HERE (client-ui.tsx imports them without a cycle) — any
// island that adds to the cart dispatches the event so the header cart badge
// pops and the cart drawer can refresh itself.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatMoney } from '@/lib/money';

/** Window event dispatched after any cart mutation (drawer + badge react). */
export const CART_CHANGED_EVENT = 'shop:cart-changed';

export type CartLineLite = {
  kind?: 'product' | 'bundle'; // Task 56 — bundle lines address a /b/{slug} deal
  slug: string;
  name: string;
  brand: string | null;
  unit: string;
  imageUrl: string | null;
  unitPrice: number; // integer pesewas, server-computed
  quantity: number;
  lineTotal: number;
  available: boolean;
  // Task 57 — live storewide-promotion preview (product lines only):
  promoDiscount?: number; // pesewas saved on this line (minQty met)
  promoName?: string | null; // the winning promotion's name (or the hinted one)
  promoMinQty?: number | null; // set when the promo needs MORE qty to unlock
};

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

export type CartSummary = {
  lines: CartLineLite[];
  itemCount: number;
  itemsTotal: number;
  unavailableCount: number;
  // Task 57 — applied storewide promotion savings (aggregated per promo):
  promotionDiscount: number;
  promotions: { name: string; discount: number }[];
};

/** Dispatched by every successful cart mutation (add/update/remove) so the
 *  header badge pops and the cart drawer (client-ui.tsx) stays in sync. */
export function announceCartChange(cart: CartSummary): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CART_CHANGED_EVENT, { detail: { cart } }));
  }
}

export async function postCart(body: Record<string, string>): Promise<CartSummary> {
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
 *  with JS off it posts and lands on the cart page (PRG).
 *  Task 60 bugfix: once an add succeeds the button reads "Added — view cart"
 *  and clicking it must GO to the cart, not add the same item again (the
 *  old handler re-ran the add POST on every click — the owner caught it
 *  incrementing the cart instead of navigating). */
export function AddToCartForm({ slug, inStock, prefix = '/shop' }: { slug: string; inStock: boolean; prefix?: string }) {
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
    // Task 60 — in the "Added — view cart" state the SAME button becomes the
    // go-to-cart action; it must never post another add.
    if (done) {
      router.push(`${prefix}/cart`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const cart = await postCart({ action: 'add', slug, quantity: String(qty) });
      announceCartChange(cart);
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
          aria-label={done ? 'View your cart' : undefined}
          className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Adding…' : done ? 'Added — view cart' : 'Add to cart'}
        </button>
      </form>
      {done && !error ? (
        <p className="mt-2 text-sm font-medium text-emerald-700" role="status">
          Added to your cart.{' '}
          <a href={`${prefix}/cart`} className="font-semibold underline underline-offset-2">View cart →</a>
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
 *  the pre-Stage-6 "fee quoted on the call" copy stays.
 *  Stage 7: an optional COUPON code — "apply" checks it server-side
 *  against the cart's items total (public coupon API) and the summary
 *  shows the live discount; placement re-validates and ATOMICALLY claims
 *  the code, so a preview can never create a discount the server denies. */
export function PlaceOrderForm({
  prefix,
  symbol,
  itemsTotalLabel,
  itemsTotalMinor,
  promotions,
  promotionDiscount,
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
  /** Task 57 — live storewide-promotion savings on the cart (server-computed;
   *  placement re-validates and snapshots them on the order). */
  promotions: { name: string; discount: number }[];
  promotionDiscount: number;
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
  // Stage 7 — coupon preview state (the server re-validates at placement).
  const [couponRaw, setCouponRaw] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discount: number; discountText: string } | null>(null);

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
    // Stage 7: whatever code the field carries rides the placement (the
    // server re-validates + claims); the applied-preview state only feeds
    // the summary, never the truth.
    payload.couponCode = payload.couponCode?.trim() ?? '';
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
          couponCode: payload.couponCode || null,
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

  // Stage 7 — coupon apply: the PUBLIC coupon API validates the code against
  // the SERVER-computed cart total (the browser never sends an amount). The
  // result feeds the live summary; placement re-validates authoritatively.
  async function applyCoupon() {
    const code = couponRaw.trim().toUpperCase();
    if (!code) {
      setCouponError('Type a coupon code first.');
      return;
    }
    setCouponBusy(true);
    setCouponError(null);
    try {
      const res = await fetch('/api/public/shop/coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? 'That coupon code could not be applied.');
      }
      setAppliedCoupon({
        code: json.data.code,
        discount: json.data.discount,
        discountText: json.data.discountText,
      });
      setCouponRaw(json.data.code);
    } catch (err: any) {
      setAppliedCoupon(null);
      setCouponError(err?.message ?? 'That coupon code could not be applied.');
    } finally {
      setCouponBusy(false);
    }
  }

  // Stage 6: the live delivery-fee preview (convenience only — the server
  // re-validates the zone and snapshots its rate at placement). Stage 7:
  // the applied coupon preview folds into the same live total. Task 57: the
  // storewide-promotion savings fold in too (server-recomputed at placement).
  const selectedZone =
    fulfilment === 'DELIVERY' && zones.length > 0 ? zones.find((z) => z.id === zoneId) ?? null : null;
  const totalMinor = Math.max(
    0,
    itemsTotalMinor + (selectedZone?.fee ?? 0) - (appliedCoupon?.discount ?? 0) - promotionDiscount
  );
  const totalLabel =
    selectedZone || appliedCoupon || promotionDiscount > 0 ? formatMoney(totalMinor, symbol) : itemsTotalLabel;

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

      {/* Stage 7 — coupon code. "Apply" previews the server-validated
          discount; placement re-validates and claims the code atomically. */}
      <div>
        <label htmlFor="couponCode" className="block text-sm font-semibold text-slate-700">
          Coupon code <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="couponCode"
            name="couponCode"
            type="text"
            value={couponRaw}
            onChange={(e) => {
              setCouponRaw(e.target.value.toUpperCase());
              if (appliedCoupon) setAppliedCoupon(null);
              if (couponError) setCouponError(null);
            }}
            maxLength={32}
            autoComplete="off"
            placeholder="e.g. WELCOME10"
            aria-describedby={appliedCoupon ? 'coupon-applied-note' : couponError ? 'coupon-error' : undefined}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm uppercase focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={applyCoupon}
            disabled={couponBusy || couponRaw.trim() === ''}
            className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {couponBusy ? 'Checking…' : 'Apply'}
          </button>
        </div>
        {appliedCoupon ? (
          <p id="coupon-applied-note" role="status" className="mt-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {appliedCoupon.code} applied — {formatMoney(appliedCoupon.discount, symbol)} off your items. It is
            confirmed when you place the order.
          </p>
        ) : null}
        {couponError ? (
          <p id="coupon-error" role="alert" className="mt-1.5 text-xs font-medium text-rose-700">{couponError}</p>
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
        {/* Task 57 — the live storewide-promotion savings folded into the
            payable preview (server-computed; placement snapshots them). */}
        {promotions.map((p) => (
          <div key={p.name} className="flex items-center justify-between text-sm">
            <span className="min-w-0 truncate text-emerald-400">🏷️ {p.name}</span>
            <span className="shrink-0 font-bold tabular-nums text-emerald-400">−{formatMoney(p.discount, symbol)}</span>
          </div>
        ))}
        {selectedZone ? (
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-300">Delivery — {selectedZone.name}</span>
            <span className="font-bold tabular-nums">{selectedZone.fee > 0 ? formatMoney(selectedZone.fee, symbol) : 'Free'}</span>
          </div>
        ) : null}
        {appliedCoupon ? (
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-300">Coupon — {appliedCoupon.code}</span>
            <span className="font-bold tabular-nums text-emerald-400">−{formatMoney(appliedCoupon.discount, symbol)}</span>
          </div>
        ) : null}
        {selectedZone || appliedCoupon || promotionDiscount > 0 ? (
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
        // Stage 8 §17.8: explicit opt-in — unchecked by default, the only
        // source of the marketing consent recorded at registration. Sent as
        // the checkbox's native 'on' value; formFlag() normalises server-side.
        marketing: data.get('marketing') === 'on' ? 'on' : '',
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
        <label htmlFor="reg-birthday" className="block text-sm font-semibold text-slate-700">
          Birthday <span className="font-normal text-slate-400">(optional — a little something on your day)</span>
        </label>
        <input id="reg-birthday" name="birthday" type="date" className={authInputCls} />
        <p className="mt-1 text-xs text-slate-500">Only used to send you a birthday greeting — and only if you tick the offers box.</p>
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
      {/* Stage 8 §17.8: purpose-limited marketing consent — never pre-ticked. */}
      <div className="flex items-start gap-2">
        <input
          id="reg-marketing" name="marketing" type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 accent-emerald-600"
        />
        <label htmlFor="reg-marketing" className="text-xs leading-relaxed text-slate-600">
          Email or SMS me occasional offers and news from this shop. Optional — you can ask us to stop
          any time, and we only do this if you tick the box.
        </label>
      </div>
      <p className="text-xs leading-relaxed text-slate-500">
        By creating an account you agree to our{' '}
        <a href="/shop/privacy" className="font-semibold text-emerald-700 hover:text-emerald-800">privacy notice</a>.
      </p>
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

// ---------------------------------------------------------------------------
// Stage 7 — product reviews (PDP) + return requests (account order detail)
// ---------------------------------------------------------------------------

/**
 * PDP review form (reviews must be admin-ENABLED for this to render at all).
 * Signed-in customers only — the API refuses guests with an honest 401.
 * Submissions land PENDING for moderation; the success copy says exactly
 * that (never an instant-review promise).
 */
export function ReviewForm({ slug, signedIn, loginHref }: { slug: string; signedIn: boolean; loginHref: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    try {
      const res = await fetch('/api/public/shop/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug,
          rating,
          title: String(data.get('title') ?? '').trim() || null,
          body: String(data.get('body') ?? ''),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? 'Your review could not be submitted right now.');
      }
      setDone(true);
    } catch (err: any) {
      setError(err?.message ?? 'Your review could not be submitted right now.');
    } finally {
      setBusy(false);
    }
  }

  const inputCls = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none';

  if (done) {
    return (
      <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
        Thank you — your review was received and will appear once our team approves it.
      </p>
    );
  }

  if (!signedIn) {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
        <a href={loginHref} className="font-semibold text-emerald-700 underline underline-offset-2">Sign in</a> to write a
        review for this product.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3" aria-label="Write a review">
      <div>
        <span id="rating-label" className="block text-sm font-semibold text-slate-700">Your rating</span>
        <div className="mt-1.5 flex items-center gap-1" role="radiogroup" aria-labelledby="rating-label">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={`${n} star${n > 1 ? 's' : ''}`}
              onMouseEnter={() => setHover(n)}
              onMouseLeave={() => setHover(0)}
              onClick={() => setRating(n)}
              className="rounded p-0.5 text-2xl leading-none transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500"
            >
              <span className={(hover || rating) >= n ? 'text-amber-400' : 'text-slate-300'}>★</span>
            </button>
          ))}
          {rating > 0 ? <span className="ml-2 text-xs font-semibold text-slate-600">{rating}/5</span> : null}
        </div>
      </div>
      <div>
        <label htmlFor="review-title" className="block text-sm font-semibold text-slate-700">
          Title <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <input id="review-title" name="title" type="text" maxLength={160} className={inputCls} placeholder="Sum it up in a few words" />
      </div>
      <div>
        <label htmlFor="review-body" className="block text-sm font-semibold text-slate-700">
          Your review <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <textarea id="review-body" name="body" required minLength={5} maxLength={2000} rows={4} className={inputCls} placeholder="What did you like or not like? How was the quality?" />
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700">{error}</p>
      ) : null}
      <button
        type="submit"
        disabled={busy || rating === 0}
        className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Sending…' : 'Submit review'}
      </button>
      <p className="text-xs text-slate-500">
        Reviews are checked by our team before they appear. Verified purchases are marked when your completed orders include this product.
      </p>
    </form>
  );
}

/**
 * Customer return-request form on a COMPLETED order's detail page (account).
 * Items + quantities are re-validated server-side against the order; at most
 * one request exists per order. The island is rendered only when the order
 * is COMPLETED and no request exists yet (the page passes both facts).
 */
export function ReturnRequestForm({
  orderNumber,
  items,
}: {
  orderNumber: string;
  items: { id: string; name: string; quantity: number }[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);

  const chosen = Object.entries(selected).filter(([, q]) => q > 0);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (chosen.length === 0) {
      setError('Please tick at least one item to return.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/public/shop/account/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber,
          items: chosen.map(([itemId, quantity]) => ({ itemId, quantity })),
          reason,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? 'Your return request could not be sent.');
      }
      setDone(true);
    } catch (err: any) {
      setError(err?.message ?? 'Your return request could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  const inputCls = 'mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none';

  if (done) {
    return (
      <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
        Your return request was sent — our team will contact you about bringing the items back.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3" aria-label="Request a return">
      <fieldset>
        <legend className="text-sm font-semibold text-slate-700">Which items are you returning?</legend>
        <div className="mt-2 space-y-2">
          {items.map((it) => {
            const qty = selected[it.id] ?? 0;
            return (
              <label
                key={it.id}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition ${
                  qty > 0 ? 'border-emerald-500 bg-emerald-50/50' : 'border-slate-200 bg-white'
                }`}
              >
                <input
                  type="checkbox"
                  checked={qty > 0}
                  onChange={(e) => setSelected((s) => ({ ...s, [it.id]: e.target.checked ? 1 : 0 }))}
                  className="accent-emerald-600"
                />
                <span className="min-w-0 flex-1 text-sm font-medium text-slate-800">{it.name}</span>
                {qty > 0 ? (
                  <select
                    aria-label={`How many of ${it.name} to return`}
                    value={qty}
                    onChange={(e) => setSelected((s) => ({ ...s, [it.id]: Math.max(1, Math.min(it.quantity, Number(e.target.value))) }))}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    {Array.from({ length: it.quantity }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>Return {n}</option>
                    ))}
                  </select>
                ) : (
                  <span className="text-xs text-slate-500">× {it.quantity} ordered</span>
                )}
              </label>
            );
          })}
        </div>
      </fieldset>
      <div>
        <label htmlFor="return-reason" className="block text-sm font-semibold text-slate-700">
          Why are you returning {chosen.length === 1 ? 'this item' : 'these items'}? <span className="text-rose-600" aria-hidden>*</span>
        </label>
        <textarea
          id="return-reason"
          rows={3}
          maxLength={600}
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Tell us what went wrong — it helps us fix it."
          className={inputCls}
        />
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700">{error}</p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Sending…' : 'Send return request'}
      </button>
      <p className="text-xs text-slate-500">
        Our team reviews every request and will contact you to arrange the return. Goods are checked on arrival and refunds
        follow your payment method.
      </p>
    </form>
  );
}

// ===========================================================================
// Task 54 — recently-viewed tracking + receipt printing
// ===========================================================================

/** localStorage key for the recently-viewed slug trail (most-recent first,
 * capped at 10). Purely LOCAL browsing history — it never leaves the
 * customer's browser and is never sent to the server (the rail fetches the
 * product data by slug, exactly like a normal page visit). */
export const RECENTLY_VIEWED_KEY = 'repent-shop-recently-viewed';

export function readRecentlyViewed(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENTLY_VIEWED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

function writeRecentlyViewed(slugs: string[]): void {
  try {
    window.localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify(slugs.slice(0, 10)));
  } catch {
    /* private mode / storage disabled — tracking is a pure enhancement */
  }
}

/** Records a product view on the PDP (most-recent-first, de-duplicated,
 * capped at 10). Renders nothing; progressive enhancement only — without JS
 * there is simply no trail, and no rail ever renders. */
export function TrackProductView({ slug }: { slug: string }) {
  useEffect(() => {
    if (!slug) return;
    const list = readRecentlyViewed();
    writeRecentlyViewed([slug, ...list.filter((s) => s !== slug)]);
  }, [slug]);
  return null;
}

/** Print button for the account receipt page. The receipt carries
 * id="report-print" (the app-wide A4 report print target), so this is a
 * plain window.print() — the global print stylesheet isolates the receipt
 * on paper. Without JavaScript the page still renders and the browser's
 * own Print menu prints the same receipt. */
export function PrintReceiptButton({ label = 'Print receipt' }: { label?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
        <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M6 14h12v7H6z" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Task 60 — customer in-app notifications
// ---------------------------------------------------------------------------

export type ShopNotificationView = {
  id: string;
  event: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  isRead: boolean;
  createdAtLabel: string;
};

/** Resolve a stored notification link (shop-relative, no /shop segment) to a
 *  real href for the current host: internal links ride the page's prefix so
 *  they stay correct on both the clean shop domain and the POS host; external
 *  http(s) links open as-is. */
export function shopNotificationHref(link: string, prefix: string): string {
  if (/^https?:\/\//i.test(link)) return link;
  return `${prefix}/${link.replace(/^\/+/, '')}`;
}

/**
 * The signed-in customer's notification list. Every row is a REAL Link (the
 * page also works with JavaScript off — it just navigates without the
 * mark-read enhancement); with JS on, clicking an unread row fires a
 * fire-and-forget mark-read so the badge clears by the next render. The
 * "Mark all read" control is a plain form (PRG without JS, refresh with).
 */
export function ShopNotificationsList({ items, prefix, unreadCount }: {
  items: ShopNotificationView[];
  prefix: string;
  unreadCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const markRead = (n: ShopNotificationView) => {
    if (n.isRead) return;
    void fetch('/api/public/shop/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read', ids: [n.id] }),
    }).catch(() => null);
  };

  const markAll = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/api/public/shop/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read', all: true }),
      });
      router.refresh();
    } catch {
      /* the plain form fallback would PRG; with JS a failure just leaves the rows as-is */
    } finally {
      setBusy(false);
    }
  };

  if (items.length === 0) {
    return (
      <p className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">
        No notifications yet. Order updates, return decisions and review news will appear here.
      </p>
    );
  }

  return (
    <div>
      {unreadCount > 0 && (
        <form method="post" action="/api/public/shop/notifications" onSubmit={markAll} className="mt-3 flex justify-end">
          <input type="hidden" name="action" value="read" />
          <input type="hidden" name="all" value="true" />
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-emerald-400 hover:text-emerald-700 disabled:opacity-60"
          >
            {busy ? 'Marking…' : `Mark all read (${unreadCount})`}
          </button>
        </form>
      )}
      <ul className="mt-3 space-y-3" aria-label="Your notifications">
        {items.map((n) => {
          const success = n.type === 'SUCCESS';
          const warn = n.type === 'WARNING';
          const href = n.link ? shopNotificationHref(n.link, prefix) : null;
          const inner = (
            <span className={`flex items-start gap-3 p-4 ${n.isRead ? '' : 'bg-emerald-50/60'}`}>
              <span
                aria-hidden
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                  success ? 'bg-emerald-100 text-emerald-700' : warn ? 'bg-amber-100 text-amber-700' : 'bg-sky-100 text-sky-700'
                }`}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                  {n.event.startsWith('REVIEW') ? (
                    <path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6L12 16.8l-5.4 2.9 1.1-6L3.2 9.4l6.1-.8L12 3z" strokeLinejoin="round" />
                  ) : n.event.startsWith('RETURN') ? (
                    <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v3" strokeLinecap="round" strokeLinejoin="round" />
                  ) : (
                    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" strokeLinecap="round" strokeLinejoin="round" />
                  )}
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className={`flex flex-wrap items-center gap-2 ${n.isRead ? '' : 'font-semibold'}`}>
                  <span className="text-sm leading-snug">{n.title}</span>
                  {!n.isRead && (
                    <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">new</span>
                  )}
                </span>
                <span className="mt-1 block text-sm text-slate-600">{n.body}</span>
                <span className="mt-1.5 flex items-center gap-2 text-xs text-slate-400">
                  <time>{n.createdAtLabel}</time>
                  {href && (
                    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                      Open
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3 w-3" aria-hidden>
                        <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  )}
                </span>
              </span>
            </span>
          );
          return (
            <li key={n.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:border-emerald-300 hover:shadow-md">
              {href ? (
                <Link href={href} onClick={() => markRead(n)} className="block focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-emerald-500">
                  {inner}
                </Link>
              ) : (
                <div>{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
