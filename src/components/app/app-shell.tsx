'use client';
// Repent Enterprise — application shell: sidebar, header, module router, footer.
// Developed and Powered by KINGSTECH PLC.
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, can } from './store';
import { NAV, findNavItem } from './nav';
import { LoginScreen } from './login';
import { Loading } from './shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Store, LogOut, Menu, Wifi, WifiOff, UserCircle2, Building2 } from 'lucide-react';

// Module registry — each module is a self-contained view.
const Modules: Record<string, React.LazyExoticComponent<React.ComponentType>> = {
  dashboard: React.lazy(() => import('@/components/modules/dashboard')),
  pos: React.lazy(() => import('@/components/modules/pos')),
  sales: React.lazy(() => import('@/components/modules/sales')),
  returns: React.lazy(() => import('@/components/modules/returns')),
  payments: React.lazy(() => import('@/components/modules/payments')),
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
  accounting: React.lazy(() => import('@/components/modules/accounting')),
  reports: React.lazy(() => import('@/components/modules/reports')),
  branches: React.lazy(() => import('@/components/modules/branches')),
  staff: React.lazy(() => import('@/components/modules/staff')),
  notifications: React.lazy(() => import('@/components/modules/notifications')),
  sync: React.lazy(() => import('@/components/modules/sync')),
  audit: React.lazy(() => import('@/components/modules/audit')),
  integrations: React.lazy(() => import('@/components/modules/integrations')),
  settings: React.lazy(() => import('@/components/modules/settings')),
};

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const { user, view, setView } = useApp();
  const groups = useMemo(() => {
    return NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(user, i.permission)) })).filter((g) => g.items.length > 0);
  }, [user]);

  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-4 py-3">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">{g.label}</p>
          <ul>
            {g.items.map((item) => {
              const Icon = item.icon;
              const active = view === item.key;
              return (
                <li key={item.key}>
                  <button
                    onClick={() => { setView(item.key); onNavigate?.(); }}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md text-left transition-colors ${
                      active ? 'bg-emerald-600 text-white font-medium shadow-sm' : 'text-slate-700 hover:bg-muted'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden />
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
  const { booted, loadingSession, user, org, branches, activeBranchId, setActiveBranch, view, setView, online, logout } = useApp();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  // Reset the main pane scroll position when switching views (app-like navigation).
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [view]);

  useEffect(() => { useApp.getState().boot(); }, []);

  // Register service worker for offline app shell (PWA).
  // Network-first navigation keeps development hot-reload working;
  // browsers only allow SW in secure contexts (https or localhost).
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell unavailable; app still works online */ });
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
      <div className="min-h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="h-12 w-12 rounded-xl bg-emerald-600 flex items-center justify-center">
            <Store className="h-6 w-6 text-white" aria-hidden />
          </div>
          <p className="text-sm text-muted-foreground">Loading Repent Enterprise…</p>
        </div>
      </div>
    );
  }

  if (!user) return <LoginScreen />;

  const ActiveModule = Modules[view] ?? Modules.dashboard;

  // Desktop (lg+): fixed app shell — header, sidebar and footer stay in place;
  // only the main pane scrolls. Mobile keeps natural document scrolling.
  return (
    <div className="min-h-screen flex flex-col bg-slate-50/60 lg:h-screen lg:overflow-hidden">
      {/* Header */}
      <header className="sticky top-0 z-40 shrink-0 border-b bg-white/95 backdrop-blur">
        <div className="flex items-center gap-2 px-3 sm:px-4 h-14">
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-0 w-72 overflow-y-auto">
              <div className="px-4 pt-4 pb-2 border-b">
                <p className="font-semibold">Repent Enterprise</p>
                <p className="text-xs text-muted-foreground">POS &amp; Retail Management</p>
              </div>
              <SidebarNav onNavigate={() => setMobileNavOpen(false)} />
            </SheetContent>
          </Sheet>

          <div className="flex items-center gap-2 cursor-default">
            <div className="h-8 w-8 rounded-lg bg-emerald-600 flex items-center justify-center">
              <Store className="h-4.5 w-4.5 text-white" aria-hidden />
            </div>
            <div className="hidden sm:block leading-tight">
              <p className="font-semibold text-sm">{org?.name ?? 'Repent Enterprise'}</p>
              <p className="text-[11px] text-muted-foreground">POS &amp; Retail Management System</p>
            </div>
          </div>

          <div className="flex-1" />

          {branches.length > 1 && (
            <div className="hidden sm:flex items-center gap-1.5 text-sm text-muted-foreground mr-1">
              <Building2 className="h-4 w-4" aria-hidden />
              <Select value={activeBranchId ?? undefined} onValueChange={setActiveBranch}>
                <SelectTrigger className="h-9 w-[180px] bg-white" aria-label="Select branch">
                  <SelectValue placeholder="Branch" />
                </SelectTrigger>
                <SelectContent>
                  {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <span
            className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full border ${
              online ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-700'
            }`}
            title={online ? 'Connected' : 'Offline — queued sales will sync when back online'}
          >
            {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{online ? 'Online' : 'Offline'}</span>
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
                <p className="text-xs text-muted-foreground font-normal">{user.role ?? 'Super Administrator'}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={async () => { await logout(); }}>
                <LogOut className="mr-2 h-4 w-4" /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex flex-1 lg:min-h-0">
        {/* Desktop sidebar — independently scrollable, never moves with main content */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 border-r bg-white">
          <div className="flex-1 overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
            <SidebarNav />
          </div>
        </aside>

        {/* Main content — the only scrolling area on desktop */}
        <main ref={mainRef} className="flex-1 min-w-0 lg:overflow-y-auto p-3 sm:p-5 pb-6" style={{ scrollbarWidth: 'thin' }}>
          <Suspense fallback={<Loading rows={6} />}>
            <ActiveModule />
          </Suspense>
        </main>
      </div>

      {/* Footer — pinned to the bottom of the viewport on desktop; natural bottom on mobile */}
      <footer className="mt-auto shrink-0 border-t bg-white">
        <div className="px-4 py-3 text-center text-xs text-muted-foreground">
          {org?.name ?? 'Repent Enterprise'} — POS &amp; Retail Management System · Developed and Powered by{' '}
          <span className="font-semibold text-slate-700">KINGSTECH PLC</span>
        </div>
      </footer>
    </div>
  );
}
