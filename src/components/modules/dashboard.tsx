'use client';
// Repent Enterprise — dashboard (real persisted data only, empty states when none).
// Task 66: genuine offline support — the last successful figures are cached
// per branch/shop scope and, when the dashboard cannot reach the server, are
// rendered with an honest "last known figures" banner instead of a dead-end
// error. Reconnecting re-fetches automatically.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import { apiGet, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, StatCard, Money, StatusBadge, EmptyState, Loading, formatDate, Badge2 } from '../app/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertTriangle, CalendarClock, ShoppingCart, Receipt, Wallet, Boxes, ClipboardList, CloudOff, Store, Route, WifiOff } from 'lucide-react';

type Dash = {
  date: string;
  storefront: { id: string; name: string; code: string } | null;
  today: { salesTotal: number; count: number; avgBasket: number; grossProfit: number };
  byMethod: { method: string; amount: number }[];
  recentSales: { id: string; code: string; total: number; createdAt: string; branch: string; shop: string | null; cashier: string; channel: string; status: string }[];
  lowStock: { id: string; name: string; sku: string; onHand: number; reorderLevel: number }[];
  expiringBatches: { id: string; batchNumber: string; expiryDate: string; qtyRemaining: number; product: string }[];
  openRegisters: { id: string; register: string; branch: string; shop: string | null; cashier: string; openedAt: string; openingFloat: number }[];
  supplierOutstanding: number;
  pendingSyncConflicts: number;
  pendingWholesaleOrders: number;
  outreach: { activeTrips: number; activeRevenue: number };
  branchComparison: { branch: string; total: number }[];
  shopComparison: { name: string; total: number }[];
};

const DASH_SNAPSHOT_PREFIX = 're_dash_v1:';
const DASH_SNAPSHOT_MAX_AGE_MS = 24 * 3600 * 1000; // older than a day is not "last known" — show the honest empty state

function saveDashSnapshot(scopeKey: string, data: Dash): void {
  try {
    window.localStorage.setItem(`${DASH_SNAPSHOT_PREFIX}${scopeKey}`, JSON.stringify({ at: Date.now(), data }));
  } catch { /* storage full/blocked — next visit simply has no snapshot */ }
}

function loadDashSnapshot(scopeKey: string): { at: number; data: Dash } | null {
  try {
    const raw = window.localStorage.getItem(`${DASH_SNAPSHOT_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const s = JSON.parse(raw) as { at: number; data: Dash };
    if (!s?.at || !s?.data || Date.now() - s.at > DASH_SNAPSHOT_MAX_AGE_MS) return null;
    return s;
  } catch {
    return null;
  }
}

export default function DashboardModule() {
  const { user, branches, storefronts, activeBranchId, setActiveBranch, activeStorefrontId, setView, online } = useApp();
  const canOutreach = can(user, 'outreach.view');
  const [data, setData] = useState<Dash | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  // Task 66 — when figures come from the offline snapshot rather than the server.
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  const multiBranch = !user?.branchId && branches.length > 1;
  const activeShop = storefronts.find((s) => s.id === ((user?.storefrontId ?? activeStorefrontId) || ''));
  const scopeKey = `${user?.branchId ?? activeBranchId ?? 'all'}:${user?.storefrontId ?? activeStorefrontId ?? ''}`;
  const loading = loadedFor !== scopeKey;

  useEffect(() => {
    let cancel = false;
    apiGet<Dash>(`/api/dashboard${qs({ branchId: user?.branchId ? undefined : activeBranchId, storefrontId: user?.storefrontId ? undefined : (activeStorefrontId || undefined) })}`)
      .then((d) => {
        if (cancel) return;
        setData(d);
        setSnapshotAt(null);
        setLoadedFor(scopeKey);
        saveDashSnapshot(scopeKey, d); // Task 66 — cache for the next offline visit
      })
      .catch(() => {
        if (cancel) return;
        // Task 66 — server unreachable: show the last known figures (with an
        // honest banner) instead of a dead-end error. A scope switch offline
        // simply has no snapshot for that scope — the honest empty state says so.
        const snap = loadDashSnapshot(scopeKey);
        if (snap) {
          setData(snap.data);
          setSnapshotAt(snap.at);
        } else {
          setData(null);
          setSnapshotAt(null);
        }
        setLoadedFor(scopeKey);
      });
    return () => { cancel = true; };
  }, [scopeKey, activeBranchId, activeStorefrontId, user?.branchId, user?.storefrontId, online]); // online: reconnect re-fetches automatically

  if (loading) return <Loading rows={8} />;
  if (!data) {
    return (
      <div>
        <PageHeader title="Dashboard" description="Today's overview" />
        <EmptyState
          title={!online ? 'You are offline' : 'Dashboard unavailable'}
          description={!online
            ? 'Dashboard figures need a connection to the server — and this device has no recent snapshot for this branch/shop yet. The POS terminal still sells from its offline catalog and queues cash sales; reconnect once and these figures return automatically.'
            : 'Could not load dashboard data. Please refresh.'}
        />
      </div>
    );
  }

  const hasSales = data.today.count > 0;
  const snapshotTime = snapshotAt
    ? new Date(snapshotAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
  const snapshotDate = snapshotAt
    ? new Date(snapshotAt).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
    : null;

  return (
    <div>
      <PageHeader
        title={activeShop ? `${activeShop.name} — Dashboard` : 'Dashboard'}
        description={`Today's overview${activeShop ? ` for ${activeShop.name}` : multiBranch && activeBranchId ? ` — ${branches.find((b) => b.id === activeBranchId)?.name}` : ''}`}
        actions={multiBranch ? (
          <Select value={activeBranchId ?? 'all'} onValueChange={(v) => setActiveBranch(v === 'all' ? '' : v)}>
            <SelectTrigger className="w-[200px] bg-background" aria-label="Branch filter"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : undefined}
      />

      {snapshotTime && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2" role="status">
          <WifiOff className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          <span>
            <span className="font-medium">Offline — last known figures</span> as of {snapshotDate}, {snapshotTime}. These are not live: the
            server could not be reached for this branch/shop. Reconnect and they refresh automatically; meanwhile the POS keeps selling and queueing.
          </span>
        </div>
      )}

      {!hasSales && (
        <div className="mb-4 rounded-lg border border-dashed bg-card p-4 text-sm text-muted-foreground">
          No sales recorded yet today. Once transactions are made, live figures will appear here.
        </div>
      )}

      <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Today's Sales" value={<Money minor={data.today.salesTotal} />} sub={`${data.today.count} transaction${data.today.count === 1 ? '' : 's'}`} icon={<ShoppingCart className="h-5 w-5" />} tone="navy" />
        {canOutreach && data.outreach.activeTrips > 0 && (
          <StatCard
            title="Outreach in the Field" value={<Money minor={data.outreach.activeRevenue} />}
            sub={`${data.outreach.activeTrips} trip${data.outreach.activeTrips === 1 ? '' : 's'} out selling now`}
            icon={<Route className="h-5 w-5" />} tone="gold"
          />
        )}
        <StatCard title="Avg. Transaction" value={<Money minor={data.today.avgBasket} />} sub="today" icon={<Receipt className="h-5 w-5" />} tone="gold" />
        <StatCard title="Gross Profit (today)" value={<Money minor={data.today.grossProfit} />} sub="sales value − cost of goods" icon={<Wallet className="h-5 w-5" />} tone="green" />
        <StatCard title="Supplier Outstanding" value={<Money minor={data.supplierOutstanding} />} sub="goods received − payments" icon={<Store className="h-5 w-5" />} tone="rose" />
      </div>

      <div className="grid lg:grid-cols-2 gap-4 mt-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Sales by Payment Method (today)</CardTitle></CardHeader>
          <CardContent>
            {data.byMethod.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No payments recorded yet today.</p>
            ) : (
              <div className="space-y-2">
                {data.byMethod.map((m) => {
                  const max = Math.max(...data.byMethod.map((x) => x.amount), 1);
                  return (
                    <div key={m.method}>
                      <div className="flex justify-between text-sm mb-1">
                        <span className="capitalize">{m.method.replaceAll('_', ' ').toLowerCase()}</span>
                        <span className="tabular-nums font-medium"><Money minor={m.amount} /></span>
                      </div>
                      <div className="h-2 rounded-full bg-muted overflow-hidden">
                        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.max(4, (m.amount / max) * 100)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-sm font-medium">Open Registers</CardTitle>
            {data.openRegisters.length > 0 && (
              <button className="text-xs text-emerald-700 hover:underline" onClick={() => setView('payments')}>
                Cash-up / close →
              </button>
            )}
          </CardHeader>
          <CardContent>
            {data.openRegisters.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No open registers. Open one from the POS terminal to begin selling.</p>
            ) : (
              <ul className="divide-y text-sm max-h-56 overflow-y-auto">
                {data.openRegisters.map((r) => (
                  <li key={r.id} className="py-2 flex justify-between items-center">
                    <div>
                      <p className="font-medium">{r.register} <span className="text-muted-foreground">· {r.shop ?? r.branch}</span></p>
                      <p className="text-xs text-muted-foreground">{r.cashier} · opened {formatDate(r.openedAt)}</p>
                    </div>
                    <Badge2 tone="sky">Float <Money minor={r.openingFloat} /></Badge2>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" /> Low Stock ({data.lowStock.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.lowStock.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No products below reorder level.</p>
            ) : (
              <ul className="divide-y text-sm max-h-56 overflow-y-auto">
                {data.lowStock.map((p) => (
                  <li key={p.id} className="py-2 flex justify-between items-center">
                    <div><p className="font-medium truncate">{p.name}</p><p className="text-xs text-muted-foreground">{p.sku}</p></div>
                    <Badge2 tone={p.onHand <= 0 ? 'rose' : 'amber'}>{p.onHand} on hand / reorder at {p.reorderLevel}</Badge2>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-600" /> Expiring Within 30 Days ({data.expiringBatches.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.expiringBatches.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No batches expiring soon.</p>
            ) : (
              <ul className="divide-y text-sm max-h-56 overflow-y-auto">
                {data.expiringBatches.map((b) => (
                  <li key={b.id} className="py-2 flex justify-between items-center">
                    <div><p className="font-medium truncate">{b.product}</p><p className="text-xs text-muted-foreground">Batch {b.batchNumber} · {b.qtyRemaining} left</p></div>
                    <Badge2 tone="amber">{formatDate(b.expiryDate, false)}</Badge2>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {data.shopComparison.length > 0 && (
        <Card className="mt-4">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Today&rsquo;s Sales by Shop</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {data.shopComparison.map((s) => (
              <div key={s.name} className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground truncate">{s.name}</p>
                <p className="font-semibold mt-1"><Money minor={s.total} /></p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {data.branchComparison.length > 0 && (
        <Card className="mt-4">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Today's Sales by Branch</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {data.branchComparison.map((b) => (
              <div key={b.branch} className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">{b.branch}</p>
                <p className="font-semibold mt-1"><Money minor={b.total} /></p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card className="mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Receipt className="h-4 w-4" /> Recent Sales
            <button className="ml-auto text-xs text-emerald-700 hover:underline" onClick={() => setView('sales')}>View all →</button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.recentSales.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No sales recorded yet.</p>
          ) : (
            <div className="border rounded-lg overflow-auto max-h-72">
              <table className="w-full text-sm">
                <thead className="thead-brand sticky top-0">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Receipt</th>
                    <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Branch</th>
                    <th className="text-left font-medium px-3 py-2 hidden md:table-cell">Cashier</th>
                    <th className="text-left font-medium px-3 py-2">Date</th>
                    <th className="text-left font-medium px-3 py-2">Status</th>
                    <th className="text-right font-medium px-3 py-2">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentSales.map((s) => (
                    <tr key={s.id} className="border-t">
                      <td className="px-3 py-2 font-medium">{s.code}{s.channel === 'WHOLESALE' && <Badge2 tone="sky">wholesale</Badge2>}</td>
                      <td className="px-3 py-2 hidden sm:table-cell">{s.branch}{s.shop ? <span className="text-muted-foreground"> · {s.shop}</span> : null}</td>
                      <td className="px-3 py-2 hidden md:table-cell">{s.cashier}</td>
                      <td className="px-3 py-2 text-muted-foreground">{formatDate(s.createdAt)}</td>
                      <td className="px-3 py-2"><StatusBadge status={s.status} /></td>
                      <td className="px-3 py-2 text-right font-medium"><Money minor={s.total} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {(data.pendingSyncConflicts > 0 || data.pendingWholesaleOrders > 0) && (
        <div className="mt-4 grid sm:grid-cols-2 gap-3">
          {data.pendingSyncConflicts > 0 && (
            <button onClick={() => setView('sync')} className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-left hover:bg-amber-100 transition-colors">
              <CloudOff className="h-5 w-5 text-amber-600" />
              <div>
                <p className="text-sm font-medium">{data.pendingSyncConflicts} offline sync conflict{data.pendingSyncConflicts === 1 ? '' : 's'} need review</p>
                <p className="text-xs text-muted-foreground">Tap to review and resolve</p>
              </div>
            </button>
          )}
          {data.pendingWholesaleOrders > 0 && (
            <button onClick={() => setView('wholesale-orders')} className="flex items-center gap-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-left hover:bg-sky-100 transition-colors">
              <ClipboardList className="h-5 w-5 text-sky-600" />
              <div>
                <p className="text-sm font-medium">{data.pendingWholesaleOrders} wholesale order{data.pendingWholesaleOrders === 1 ? '' : 's'} in progress</p>
                <p className="text-xs text-muted-foreground">Tap to view fulfilment pipeline</p>
              </div>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
