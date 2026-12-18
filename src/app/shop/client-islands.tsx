'use client';
// Repent Enterprise — storefront client islands (e-commerce Stage 2).
// Developed and Powered by KINGTECH PLC.
//
// Deliberately the ONLY client-side JavaScript in the public storefront:
//   - ProductGallery: main image + thumbnail switcher for multi-image
//     products (keyboard accessible, degrades to the cover when JS is off —
//     the server always renders the first image).
//   - SortSelect: auto-submitting <select> for catalogue ordering. Its form
//     is a plain GET form, so without JavaScript it still works (Enter or
//     the explicit button); with JavaScript the change submits instantly.
// Everything else on the shop renders on the server.
import React, { useState } from 'react';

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
              { }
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
