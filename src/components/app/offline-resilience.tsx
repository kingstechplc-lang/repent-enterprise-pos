'use client';
// Repent Enterprise — offline resilience layer for the module router (Task 66).
// Developed and Powered by KINGSTECH PLC.
//
// Three defenses, one purpose: EVERY section must work offline on a till that
// has been online at least once — and when something is genuinely missing,
// the app must show an honest, recoverable screen instead of Next.js's raw
// white "Application error: a client-side exception has occurred".
//
// 1. ModuleErrorBoundary — each module view renders inside its own boundary.
//    A lazy chunk that fails to import offline (the section was never opened
//    while online, or the browser evicted cached chunks under storage
//    pressure) now lands on an honest card with Reload — not a crash.
//    React.lazy CACHES a rejected import, so "Try again" alone cannot heal a
//    failed chunk; the honest recovery is a reload once back online.
//
// 2. warmAllModuleChunks — after the app boots ONLINE, in idle time, every
//    lazy module is imported once so its chunk enters the service-worker
//    cache. After ANY single online visit, every section works offline.
//    Already-cached chunks are free (immutable, zero bytes re-downloaded).
//
// 3. requestPersistentStorage — tills keep months of uptime; browsers may
//    evict SW caches + IndexedDB under storage pressure. Persistent storage
//    marks this origin's offline data as durable so the shell, chunks,
//    offline tickets and queued sales survive.
import React from 'react';
import { WifiOff, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Chunk-load failures — the message shape varies by bundler/browser.
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /Loading chunk|dynamically imported module|Importing a module script|error loading dynamically imported|failed to fetch/i.test(
    `${error.name} ${error.message}`,
  );
}

type BoundaryState = { error: Error | null };

export class ModuleErrorBoundary extends React.Component<
  { children: React.ReactNode; view: string },
  BoundaryState
> {
  state: BoundaryState = { error: null };

  // A new view resets the boundary — navigation away and back gives the
  // module a fresh chance (a network-blip chunk failure can succeed on the
  // next attempt once the connection is back).
  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidUpdate(prev: { view: string }) {
    if (prev.view !== this.props.view && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;

    const offline =
      (typeof navigator !== 'undefined' && !navigator.onLine) || isChunkLoadError(this.state.error);

    return (
      <div className="rounded-xl border bg-card p-6 shadow-sm max-w-xl mx-auto mt-6" role="alert">
        <div className="flex items-start gap-3">
          {offline ? (
            <WifiOff className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" aria-hidden />
          ) : (
            <AlertTriangle className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" aria-hidden />
          )}
          <div>
            <h2 className="font-semibold">This section could not open</h2>
            <p className="text-sm text-muted-foreground mt-1">
              {offline
                ? "You are offline and this section's code has not been cached on this device yet. Reconnect once, reload, and from then on it works offline too. Queued sales are safe — the POS terminal keeps selling from its offline catalog."
                : 'An unexpected error stopped this section from rendering. Reload usually fixes it; your data is safe.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={() => this.setState({ error: null })} variant="outline" size="sm">
                <RefreshCw className="mr-2 h-4 w-4" /> Try again
              </Button>
              <Button onClick={() => window.location.reload()} size="sm">
                Reload the app
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

/** Import every lazy module once so its JS chunk is cached by the service
 *  worker — the guarantee that every section opens offline. Runs only when
 *  ONLINE (a fetch offline would just fail and mean nothing) and in idle
 *  time so it never competes with the user's first interaction. */
const WARM_IMPORTS = [
  () => import('@/components/modules/dashboard'),
  () => import('@/components/modules/pos'),
  () => import('@/components/modules/outreach'),
  () => import('@/components/modules/sales'),
  () => import('@/components/modules/print-center'),
  () => import('@/components/modules/returns'),
  () => import('@/components/modules/payments'),
  () => import('@/components/modules/gateway-payments'),
  () => import('@/components/modules/products'),
  () => import('@/components/modules/inventory'),
  () => import('@/components/modules/batches'),
  () => import('@/components/modules/stocktakes'),
  () => import('@/components/modules/transfers'),
  () => import('@/components/modules/warehouses'),
  () => import('@/components/modules/purchases'),
  () => import('@/components/modules/suppliers'),
  () => import('@/components/modules/wholesale-orders'),
  () => import('@/components/modules/wholesale-customers'),
  () => import('@/components/modules/price-lists'),
  () => import('@/components/modules/customers'),
  () => import('@/components/modules/journeys'),
  () => import('@/components/modules/loyalty'),
  () => import('@/components/modules/promotions'),
  () => import('@/components/modules/expenses'),
  () => import('@/components/modules/purchase-credits'),
  () => import('@/components/modules/accounting'),
  () => import('@/components/modules/reports'),
  () => import('@/components/modules/ai'),
  () => import('@/components/modules/branches'),
  () => import('@/components/modules/storefronts'),
  () => import('@/components/modules/ecommerce'),
  () => import('@/components/modules/staff'),
  () => import('@/components/modules/notifications'),
  () => import('@/components/modules/sync'),
  () => import('@/components/modules/audit'),
  () => import('@/components/modules/integrations'),
  () => import('@/components/modules/go-live'),
  () => import('@/components/modules/settings'),
] as const;

let warmed = false;

export function warmAllModuleChunks(): void {
  if (warmed || typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return; // only meaningful online
  warmed = true; // once per page life — idle, sequential, best-effort
  const run = async () => {
    // Sequential + spaced: never flood a slow till connection.
    for (const imp of WARM_IMPORTS) {
      try {
        await imp();
      } catch {
        /* a chunk that fails to warm simply isn't offline-available; the
           ModuleErrorBoundary explains it honestly if opened offline. */
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  };
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof idle === 'function') {
    idle(() => { void run(); }, { timeout: 4000 });
  } else {
    setTimeout(() => { void run(); }, 2500);
  }
}

/** Ask the browser to mark this origin's storage persistent — protects the
 *  offline shell, chunk cache, offline tickets and queued sales from
 *  storage-pressure eviction on long-lived tills. Best-effort, one-time. */
export function requestPersistentStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && (navigator as Navigator & { storage?: StorageManager }).storage?.persist) {
      void navigator.storage.persist().catch(() => { /* the browser simply says no — fine */ });
    }
  } catch {
    /* storage API unavailable — fine */
  }
}
