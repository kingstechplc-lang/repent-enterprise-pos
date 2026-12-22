'use client';
// Repent Enterprise — route-level error boundary (Task 66).
// Developed and Powered by KINGSTECH PLC.
//
// WHY THIS EXISTS: the app previously had NO client error boundary, so any
// client-side exception — a lazy module chunk failing to load offline, an
// unexpected render error, a stale-cache hydration fault — unmounted the
// whole app to Next.js's raw white screen ("Application error: a client-side
// exception has occurred"). That screen tells a till operator nothing and
// offers no way forward. This boundary turns EVERY such failure into a
// branded, recoverable screen with honest offline-aware guidance.
import React from 'react';
import Image from 'next/image';
import { AlertTriangle, WifiOff, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;
  // Chunk / script loading failures are the classic offline-till fault: a
  // section that was never opened while online has no cached JS chunk.
  const isChunkError = /Loading chunk|dynamically imported module|Importing a module script|failed to fetch/i.test(
    `${error.name} ${error.message}`,
  );

  function reload() {
    window.location.reload();
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-xl bg-white border border-border shadow-sm flex items-center justify-center shrink-0">
            <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="h-8 w-auto" priority />
          </div>
          <div>
            <h1 className="font-semibold text-lg leading-tight">Something went wrong</h1>
            <p className="text-sm text-muted-foreground">Repent Enterprise hit an unexpected error on this screen.</p>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2" role="status">
          {offline || isChunkError ? (
            <WifiOff className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          ) : (
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          )}
          <span>
            {offline || isChunkError
              ? 'You appear to be offline. This can happen when a section was never opened while this device was online, or the browser cleared part of its offline cache. Reconnect once and reload — after that, every section works offline on this device.'
              : 'This is usually temporary. Try again, or reload the app. Your queued offline sales are safe either way.'}
          </span>
        </div>

        <div className="mt-4 flex flex-col sm:flex-row gap-2">
          <Button onClick={() => reset()} className="flex-1">
            <RefreshCw className="mr-2 h-4 w-4" /> Try again
          </Button>
          <Button onClick={reload} variant="outline" className="flex-1">
            Reload the app
          </Button>
        </div>

        {error.digest && (
          <p className="mt-3 text-xs text-muted-foreground break-all">
            Error reference: {error.digest} — quote this when reporting the problem.
          </p>
        )}
        <p className="mt-4 pt-3 border-t text-xs text-muted-foreground">
          Developed and Powered by <span className="font-medium">KINGSTECH PLC</span>
        </p>
      </div>
    </div>
  );
}
