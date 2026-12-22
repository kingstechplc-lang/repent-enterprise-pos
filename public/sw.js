// Repent Enterprise — service worker.
// Developed and Powered by KINGSTECH PLC.
//
// OFFLINE STRATEGY (documented in docs/OFFLINE-SYNC.md):
// - App shell (HTML) + immutable static assets: cached for offline startup.
// - Navigation requests: network-first, fall back to cached shell when offline.
// - /api/* requests are NEVER satisfied from cache — business data must be
//   authoritative. Offline sales are queued in IndexedDB by the app and synced
//   idempotently when connectivity returns.
// Bump VERSION on every change to cached assets or SW behaviour — the activate
// handler deletes every cache from older versions. v2: purges pre-logo caches
// (a stale v1 asset cache left some browsers hydrating old JS against new SSR
// HTML — the hydration-mismatch report of 2026-11-05). v3: optimized logos
// (/_next/image) are now cached too — the emblem previously vanished from the
// login/loading screens whenever a till lost connectivity.
// v4 (e-commerce Stage 1): the origin now also serves the PUBLIC storefront
// at /shop. Navigations there must NEVER receive the POS shell (neither live
// nor from cache) and the POS shell cache key '/' must never be overwritten
// by shop HTML — each surface gets its own offline fallback.
// v5 (Task 66): the version bump PURGES every v4 cache on each affected
// device — tills that reported offline crashes (sections failing on a
// partially-evicted or stale chunk cache) heal automatically on their next
// online visit: fresh shell, fresh chunks, fresh image cache. Combined with
// the app's idle-time chunk warming + persistent-storage request, this makes
// the offline experience complete after a single online visit.
const VERSION = 're-pos-v5';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(['/'])).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // Never cache API responses — real-time business data.
  if (url.pathname.startsWith('/api/')) return;

  // Optimized images (next/image serves /brand/* through /_next/image?url=…).
  // The login badge, loading tile, header and receipt logos ALL use these
  // URLs — not /brand/ directly — so without this block the logo disappears
  // when the till is offline. Stale-while-revalidate: serve from cache
  // instantly, refresh in the background when online (so an updated logo
  // file heals into tills automatically, no VERSION bump required).
  if (url.pathname === '/_next/image') {
    event.respondWith((async () => {
      const cache = await caches.open(ASSET_CACHE);
      const hit = await cache.match(event.request);
      const refresh = fetch(event.request)
        .then(async (res) => {
          if (res.ok) {
            try { await cache.put(event.request, res.clone()); } catch { /* cache quota — keep serving */ }
          }
          return res;
        })
        .catch(() => null);
      if (hit) {
        event.waitUntil(refresh);
        return hit;
      }
      const live = await refresh;
      if (live) return live;
      return new Response('', { status: 504, statusText: 'Offline and not yet cached' });
    })());
    return;
  }

  // Immutable build assets: cache-first. /brand/ carries the official logo
  // (header, login, receipts) — caching it keeps offline tills fully branded.
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/brand/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/favicon.ico') {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const res = await fetch(event.request);
        if (res.ok) cache.put(event.request, res.clone());
        return res;
      })
    );
    return;
  }

  // Navigations: network-first with an offline fallback — POS and SHOP are
  // strictly partitioned by path (v4).
  if (event.request.mode === 'navigate') {
    const isShop = url.pathname === '/shop' || url.pathname.startsWith('/shop/');
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(event.request);
          // Only the POS document itself may live under the '/' shell key —
          // never let shop (or any other) HTML evict the cached POS shell.
          if (res.ok && url.pathname === '/') {
            const cache = await caches.open(SHELL_CACHE);
            cache.put('/', res.clone());
          }
          return res;
        } catch (err) {
          if (isShop) {
            // Shop offline page — its own fallback, never the POS shell.
            return new Response(
              '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">' +
              '<title>Repent Enterprise — Shop offline</title>' +
              '<body style="font-family:system-ui;padding:3rem;text-align:center;color:#0f172a">' +
              '<h1 style="color:#059669">Repent Enterprise</h1>' +
              '<p>The online shop needs an internet connection.</p>' +
              '<p>Please reconnect and try again — your POS keeps working offline on its own screen.</p>' +
              '<p style="color:#64748b;font-size:.85rem">Developed and Powered by KINGSTECH PLC</p></body>',
              { headers: { 'Content-Type': 'text/html' } }
            );
          }
          const cache = await caches.open(SHELL_CACHE);
          const shell = (await cache.match('/')) || (await cache.match(event.request));
          if (shell) return shell;
          return new Response(
            '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">' +
            '<title>Repent Enterprise — Offline</title>' +
            '<body style="font-family:system-ui;padding:3rem;text-align:center;color:#0f172a">' +
            '<h1 style="color:#059669">Repent Enterprise</h1>' +
            '<p>The app shell has not been cached on this device yet.</p>' +
            '<p>Connect to the internet once and reload — after that, the terminal keeps working offline and queues sales for sync.</p>' +
            '<p style="color:#64748b;font-size:.85rem">Developed and Powered by KINGSTECH PLC</p></body>',
            { headers: { 'Content-Type': 'text/html' } }
          );
        }
      })()
    );
  }
});
