'use client';
// Repent Enterprise — application shell: sidebar, header, module router, footer.
// Developed and Powered by KINGSTECH PLC.
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useApp, can } from './store';
import { NAV, findNavItem } from './nav';
import { LoginScreen } from './login';
import { PasswordGate, ChangePasswordDialog } from './password-gate';
import { Loading } from './shared';
// Task 66 — offline resilience: per-module error boundary (a chunk that
// fails to load offline lands on an honest card, never a white crash),
// idle-time chunk warming (every section cached after one online visit)
// and persistent-storage request for long-lived tills.
import { ModuleErrorBoundary, warmAllModuleChunks, requestPersistentStorage } from './offline-resilience';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetTitle, SheetDescription, SheetTrigger } from '@/components/ui/sheet';
import { LogOut, Menu, Wifi, WifiOff, UserCircle2, Building2, ShoppingBag, LaptopMinimal, KeyRound } from 'lucide-react';
import { apiGet } from '@/lib/api-client';
import { ThemeToggle } from './theme-toggle';
import { GatewayReturn } from './gateway-return';
import { NotificationBell } from './notification-bell';

// Module registry — each module is a self-contained view.
const Modules: Record<string, React.LazyExoticComponent<React.ComponentType>> = {
  dashboard: React.lazy(() => import('@/components/modules/dashboard')),
  pos: React.lazy(() => import('@/components/modules/pos')),
  outreach: React.lazy(() => import('@/components/modules/outreach')),
  sales: React.lazy(() => import('@/components/modules/sales')),
  'print-center': React.lazy(() => import('@/components/modules/print-center')),
  returns: React.lazy(() => import('@/components/modules/returns')),
  payments: React.lazy(() => import('@/components/modules/payments')),
  'gateway-payments': React.lazy(() => import('@/components/modules/gateway-payments')),
  products: React.lazy(() => import('@/components/modules/products')),
  inventory: React.lazy(() => import('@/components/modules/inventory')),
  batches: React.lazy(() => import('@/components/modules/batches')),
  stocktakes: React.lazy(() => import('@/components/modules/stocktakes')),
  transfers: React.lazy(() => import('@/components/modules/transfers')),
  warehouses: React.lazy(() => import('@/components/modules/warehouses')),
  purchases: React.lazy(() => import('@/components/modules/purchases')),
  suppliers: React.lazy(() => import('@/components/modules/suppliers')),
  'wholesale-orders': React.lazy(() => import('@/components/modules/wholesale-orders')),
  'wholesale-customers': React.lazy(() => import('@/components/modules/wholesale-customers')),
  'price-lists': React.lazy(() => import('@/components/modules/price-lists')),
  customers: React.lazy(() => import('@/components/modules/customers')),
  journeys: React.lazy(() => import('@/components/modules/journeys')),
  loyalty: React.lazy(() => import('@/components/modules/loyalty')),
  promotions: React.lazy(() => import('@/components/modules/promotions')),
  expenses: React.lazy(() => import('@/components/modules/expenses')),
  'purchase-credits': React.lazy(() => import('@/components/modules/purchase-credits')),
  accounting: React.lazy(() => import('@/components/modules/accounting')),
  reports: React.lazy(() => import('@/components/modules/reports')),
  ai: React.lazy(() => import('@/components/modules/ai')),
  branches: React.lazy(() => import('@/components/modules/branches')),
  storefronts: React.lazy(() => import('@/components/modules/storefronts')),
  ecommerce: React.lazy(() => import('@/components/modules/ecommerce')),
  'site-content': React.lazy(() => import('@/components/modules/site-content')), // Task 83 — website CMS desk
  staff: React.lazy(() => import('@/components/modules/staff')),
  notifications: React.lazy(() => import('@/components/modules/notifications')),
  communication: React.lazy(() => import('@/components/modules/communication')), // Task 81 — unified SMS/email hub
  sync: React.lazy(() => import('@/components/modules/sync')),
  audit: React.lazy(() => import('@/components/modules/audit')),
  integrations: React.lazy(() => import('@/components/modules/integrations')),
  'go-live': React.lazy(() => import('@/components/modules/go-live')), // Stage 9 — live launch checklist
  settings: React.lazy(() => import('@/components/modules/settings')),
};

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const { user, view, setView } = useApp();
  const navRef = useRef<HTMLElement>(null);
  const groups = useMemo(() => {
    return NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(user, i.permission)) })).filter((g) => g.items.length > 0);
  }, [user]);

  // Keep the ACTIVE nav item visible whenever the view changes — including
  // hash navigation / reloads (e.g. landing directly on #/ai) and permission
  // fallbacks, where the item would otherwise sit highlighted but out of
  // view. We scroll ONLY the sidebar's own scroll container (manual 'nearest'
  // math) — the native el.scrollIntoView() would also scroll EVERY ancestor,
  // including the window: if the document is ever 1px scrollable, that pushes
  // the whole shell (header included) off-screen. Never move the window here.
  useEffect(() => {
    const nav = navRef.current;
    const btn = nav?.querySelector<HTMLButtonElement>('button[aria-current="page"]');
    if (!nav || !btn) return;
    let scroller: HTMLElement | null = null;
    let p: HTMLElement | null = nav.parentElement;
    while (p && p !== document.body) {
      const oy = getComputedStyle(p).overflowY;
      if (oy === 'auto' || oy === 'scroll' || oy === 'hidden') { scroller = p; break; }
      p = p.parentElement;
    }
    if (!scroller) return;
    const cr = scroller.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    if (br.top < cr.top) scroller.scrollTop -= cr.top - br.top;
    else if (br.bottom > cr.bottom) scroller.scrollTop += br.bottom - cr.bottom;
  }, [view]);

  return (
    <nav ref={navRef} aria-label="Main navigation" className="flex flex-col gap-4 py-3">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="sticky top-0 z-20 bg-navy-950/95 dark:bg-navy-700/95 px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gold-300/80 backdrop-blur-sm">{g.label}</p>
          <ul>
            {g.items.map((item) => {
              const Icon = item.icon;
              const active = view === item.key;
              return (
                <li key={item.key}>
                  <button
                    onClick={() => { setView(item.key); onNavigate?.(); }}
                    aria-current={active ? 'page' : undefined}
                    className={`group w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md text-left transition-all duration-200 ${
                      active
                        ? 'bg-gold-500 text-navy-950 font-semibold shadow-sm'
                        : 'text-navy-100/85 hover:bg-white/10 hover:text-white hover:translate-x-0.5'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 transition-transform duration-200 ${active ? 'text-navy-950' : 'text-gold-300/70 group-hover:scale-110'}`} aria-hidden />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell() {
  const { booted, loadingSession, user, org, branches, activeBranchId, setActiveBranch, storefronts, activeStorefrontId, setActiveStorefront, view, setView, online, logout } = useApp();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Task 65 — the account-menu password dialog + the mandatory change gate.
  const [pwDialogOpen, setPwDialogOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  // Captured ONCE: the hosted-checkout return (?payref=…) is scrubbed from the
  // URL while processing — recomputing presence per render would unmount the
  // result dialog mid-verification.
  const [hasPayref] = useState(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('payref')
  );
  // One-time probe: on branch-laptop installs (APP_MODE=local) badge the header
  // so staff can tell they are working against the local replica. Cloud hub → no badge.
  const [localTill, setLocalTill] = useState<{ codeTag: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiGet<{ mode: string; codeTag: string | null }>('/api/sync/status')
      .then((d) => { if (!cancelled && d?.mode === 'local') setLocalTill({ codeTag: d.codeTag ?? null }); })
      .catch(() => { /* cloud hub or unreachable — no badge */ });
    return () => { cancelled = true; };
  }, []);

  // Reset the main pane scroll position when switching views (app-like navigation).
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [view]);

  useEffect(() => { useApp.getState().boot(); }, []);

  // Task 66 — offline resilience for tills: persistent storage protects the
  // shell/chunk cache + offline tickets from browser eviction; chunk warming
  // (online, idle time) makes every section open offline after one visit.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') {
      requestPersistentStorage();
      warmAllModuleChunks();
    }
  }, []);

  // Register service worker for offline app shell (PWA) — PRODUCTION ONLY.
  // Network-first navigation keeps development hot-reload working; but the
  // cache-first policy for /_next/static/ chunks would serve STALE JS in dev
  // (Turbopack reuses chunk URLs while their content changes on every edit),
  // so the SW must never install on a dev server. Production chunks are
  // content-hashed and immutable — cache-first is safe there.
  // Browsers only allow SW in secure contexts (https or localhost).
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell unavailable; app still works online */ });
      // When a NEW service worker takes control of this page (an update was
      // shipped and it called skipWaiting + clients.claim), reload ONCE so we
      // never run old client JS against fresh server HTML — that combination
      // is exactly what produces hydration-mismatch errors. The guard flag
      // prevents loops; pages that had no controller before (first visit)
      // skip the reload entirely.
      if (navigator.serviceWorker.controller) {
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (reloaded) return;
          reloaded = true;
          window.location.reload();
        });
      }
    }
  }, []);

  useEffect(() => {
    // Guard: if current view not permitted, fall back to first permitted view.
    if (!user) return;
    const item = findNavItem(view);
    if (item && !can(user, item.permission)) {
      const first = NAV.flatMap((g) => g.items).find((i) => can(user, i.permission));
      setView(first?.key ?? 'dashboard');
    }
  }, [user, view]);

  if (!booted || loadingSession) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          {/* Official logo — emblem mark on a white tile (reads well on light and dark) */}
          <div className="h-12 w-12 rounded-xl bg-white border border-border shadow-sm flex items-center justify-center">
            <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} priority className="h-9 w-auto" />
          </div>
          <p className="text-sm text-muted-foreground">Loading Repent Enterprise…</p>
        </div>
      </div>
    );
  }

  if (!user) return <LoginScreen />;

  // Task 65 — admin-issued credentials: the animated gate holds the app shut
  // until the staff member has set a password of their own.
  if (user.mustChangePassword) return <PasswordGate />;

  const ActiveModule = Modules[view] ?? Modules.dashboard;

  // Desktop (lg+): fixed app shell — header, sidebar and footer stay in place;
  // only the main pane scrolls. Mobile keeps natural document scrolling.
  return (
    <div className="min-h-screen flex flex-col bg-background lg:h-screen lg:overflow-hidden">
      {/* Header */}
      <header className="sticky top-0 z-40 shrink-0 border-b bg-background/95 backdrop-blur">
        <div className="flex items-center gap-2 px-3 sm:px-4 h-14 min-w-0">
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-0 w-72 overflow-y-auto bg-gradient-to-b from-navy-900 to-navy-950 dark:from-navy-700 dark:to-navy-800 border-navy-800 dark:border-navy-600/60">
              <SheetTitle className="sr-only">Main navigation</SheetTitle>
              <SheetDescription className="sr-only">Repent Enterprise POS module navigation</SheetDescription>
              <div className="px-4 pt-4 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-white shadow-sm flex items-center justify-center shrink-0">
                    <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="h-6 w-auto" />
                  </div>
                  <div className="leading-tight">
                    <p className="font-semibold text-white">Repent Enterprise</p>
                    <p className="text-[11px] text-navy-200">POS &amp; Retail Management</p>
                  </div>
                </div>
              </div>
              <SidebarNav onNavigate={() => setMobileNavOpen(false)} />
            </SheetContent>
          </Sheet>

          <div className="flex items-center gap-2 cursor-default min-w-0">
            <div className="h-8 w-8 rounded-lg bg-white border border-border dark:border-white/20 shadow-sm flex items-center justify-center shrink-0">
              <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} priority className="h-6 w-auto" />
            </div>
            <div className="hidden sm:block leading-tight min-w-0">
              <p className="font-semibold text-sm truncate">{org?.name ?? 'Repent Enterprise'}</p>
              <p className="text-[11px] text-muted-foreground truncate">POS &amp; Retail Management System</p>
            </div>
          </div>

          <div className="flex-1" />

          {branches.length > 1 && (
            <div className="hidden sm:flex items-center gap-1.5 text-sm text-muted-foreground mr-1">
              <Building2 className="h-4 w-4" aria-hidden />
              <Select value={activeBranchId ?? undefined} onValueChange={setActiveBranch}>
                <SelectTrigger className="h-9 w-[180px] bg-background" aria-label="Select branch">
                  <SelectValue placeholder="Branch" />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          {user?.storefrontId ? (
            // Shop-bound staff: a pinned badge — their shop is their whole world.
            <span
              className="hidden sm:inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full border border-gold-300 bg-gold-50 text-gold-800 font-medium"
              title={`You are assigned to ${user.storefrontName}. Ask a manager to change your shop.`}
            >
              <ShoppingBag className="h-3.5 w-3.5" aria-hidden />
              <span className="max-w-[180px] truncate">{user.storefrontName ?? 'My shop'}</span>
            </span>
          ) : storefronts.length > 0 && (
            // Multi-shop viewers (managers / super admins) narrow the context here.
            // lg+: the 190px trigger plus the branch select and status badges
            // cannot coexist on a 768px tablet row — below lg the row would
            // overflow the viewport (page-level horizontal scroll), so the shop
            // filter is a desktop-sidebar-width amenity only.
            <div className="hidden lg:flex items-center gap-1.5 text-sm text-muted-foreground mr-1">
              <ShoppingBag className="h-4 w-4" aria-hidden />
              <Select value={activeStorefrontId || 'all'} onValueChange={(v) => setActiveStorefront(v === 'all' ? '' : v)}>
                <SelectTrigger className="h-9 w-[190px] bg-background" aria-label="Shop filter">
                  <SelectValue placeholder="All shops" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All shops</SelectItem>
                  {storefronts
                    .filter((s) => !activeBranchId || s.branchId === activeBranchId)
                    .map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <NotificationBell />

          <ThemeToggle />

          {localTill && (
            <span
              className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full border border-sky-200 bg-sky-50 text-sky-700"
              title="This till runs on a local database that syncs with the head-office server"
            >
              <LaptopMinimal className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">Local{localTill.codeTag ? ` · ${localTill.codeTag}` : ''}</span>
            </span>
          )}

          <span
            className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full border ${
              online ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'
            }`}
            title={online ? 'Connected' : 'Offline — queued sales will sync when back online'}
          >
            {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{user.offline ? 'Offline · signed in offline' : online ? 'Online' : 'Offline'}</span>
          </span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Account menu">
                <UserCircle2 className="h-5 w-5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>
                <p className="font-medium">{user.name}</p>
                <p className="text-xs text-muted-foreground font-normal">{user.email}</p>
                {user.username && <p className="text-xs text-muted-foreground font-normal">Sign-in handle: {user.username}</p>}
                <p className="text-xs text-muted-foreground font-normal">{user.role ?? 'Super Administrator'}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setPwDialogOpen(true)} disabled={!!user.offline}>
                <KeyRound className="mr-2 h-4 w-4" /> Change password
              </DropdownMenuItem>
              <DropdownMenuItem onClick={async () => { await logout(); }}>
                <LogOut className="mr-2 h-4 w-4" /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex flex-1 lg:min-h-0">
        {/* Desktop sidebar — brand navy panel, independently scrollable, never moves with main content.
            Light theme: deep navy against the white canvas. Dark theme: lifted two steps lighter
            (navy-700→800 + navy-600 hairline) so the panel stays clearly distinct from the near-black canvas. */}
        <aside className="hidden lg:block w-60 shrink-0 border-r border-navy-800/70 dark:border-navy-600/60 bg-gradient-to-b from-navy-900 to-navy-950 dark:from-navy-700 dark:to-navy-800">
          <div className="h-full overflow-y-auto" style={{ scrollbarWidth: 'thin', scrollbarColor: '#2B4D88 transparent' }}>
            <div className="h-1 bg-gradient-to-r from-gold-500 via-gold-400 to-transparent" aria-hidden />
            <SidebarNav />
            <div className="px-3 pt-2 pb-4">
              <p className="text-[10px] text-navy-300/60 leading-relaxed">Developed and Powered by<br /><span className="text-gold-400/80 font-medium">KINGSTECH PLC</span></p>
            </div>
          </div>
        </aside>

        {/* Main content — the only scrolling area on desktop */}
        <main ref={mainRef} className="flex-1 min-w-0 lg:overflow-y-auto p-3 sm:p-5 pb-8 sm:pb-12" style={{ scrollbarWidth: 'thin' }}>
          {/* Task 66 — the module boundary: a failed chunk import (offline,
            never-cached section) or a module render error renders an honest
            recoverable card instead of unmounting the whole app. */}
          <ModuleErrorBoundary view={view}>
          <Suspense fallback={<Loading rows={6} />}>
            {/* Keyed wrapper — replays a soft entrance animation on every view switch.
                lg:h-full is applied ONLY to modules that need a DEFINITE height for
                internal scrolling: POS (catalog grid + cart panes) and the AI Assistant
                chat (message list + pinned composer). For every other module the
                wrapper must stay auto-height — a forced h-full makes taller modules
                OVERFLOW their box, and the overflow paints over main's bottom padding,
                leaving content visually stuck to the footer. */}
            <div key={view} className={`animate-in fade-in slide-in-from-bottom-2 duration-300 ${view === 'pos' || view === 'ai' ? 'lg:h-full' : ''}`}>
              <ActiveModule />
            </div>
          </Suspense>
          </ModuleErrorBoundary>
        </main>
      </div>

      {/* Paystack hosted-checkout return dialog (server-verified result) */}
      {hasPayref && <GatewayReturn />}

      {/* Task 65 — self-service password change (account menu) */}
      <ChangePasswordDialog open={pwDialogOpen} onOpenChange={setPwDialogOpen} />

      {/* Footer — pinned to the bottom of the viewport on desktop; natural bottom on mobile */}
      <footer className="mt-auto shrink-0 border-t border-navy-900 bg-navy-950">
        <div className="px-4 py-3 text-center text-xs text-navy-200">
          {org?.name ?? 'Repent Enterprise'} — POS &amp; Retail Management System · Developed and Powered by{' '}
          <span className="font-semibold text-gold-400">KINGSTECH PLC</span>
        </div>
      </footer>
    </div>
  );
}
