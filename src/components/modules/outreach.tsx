'use client';
// Repent Enterprise — outreach & field sales: load stock onto a trip, travel
// out to the people, sell/deliver in the field, return and reconcile.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { apiGet, apiPost, apiDelete, apiPatch, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, useList, FormDialog, Field, StatusBadge, ConfirmDialog,
  formatDate, Badge2, SearchInput, EmptyState, formatQty, Money, MoneyInput, StatCard, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { OUTREACH_STATUS } from '@/lib/types';
import {
  Route, Plus, Trash2, Truck, ShoppingBasket, PackageCheck, CheckCircle2,
  MapPin, RefreshCw, XCircle, Loader2, Wallet, Banknote, Smartphone, TrendingUp,
  Fuel, Printer, Clock, Circle, Repeat,
} from 'lucide-react';
import { printSheet } from '@/lib/print-receipt';

// ---------- types (mirror API responses) ----------

type TripRow = {
  id: string; code: string; status: string; destination: string; vehiclePlate: string | null;
  staffName: string; sourceLocationName: string;
  totalLoaded: number; totalSold: number; salesCount: number; salesTotal: number;
  cashCollected: number; cashFloat: number;
  departedAt: string | null; returnedAt: string | null; completedAt: string | null; createdAt: string;
};

type TripLine = {
  id: string; productId: string; productName: string; sku: string;
  trackStock: boolean; trackBatches: boolean;
  qtyLoaded: number; qtySold: number; qtyRemaining: number; qtyReturned: number; qtyDamaged: number;
  unitPrice: number; costPrice: number;
};

type TripSale = {
  id: string; code: string; total: number; note: string | null; createdAt: string;
  payments: { method: string; amount: number; reference: string | null }[];
};

type TripExpense = {
  id: string; category: string; amount: number; note: string | null;
  recordedBy: string; createdAt: string;
};

type TripDetail = {
  id: string; code: string; status: string; destination: string; vehiclePlate: string | null;
  cashFloat: number; note: string | null;
  salesCount: number; salesTotal: number;
  cashCollected: number; momoCollected: number; bankCollected: number; cardCollected: number;
  cashCounted: number | null; cashVariance: number | null;
  departedAt: string | null; returnedAt: string | null; completedAt: string | null; createdAt: string;
  branch: { id: string; name: string };
  sourceLocation: { id: string; name: string; code: string };
  staff: { id: string; name: string };
  lines: TripLine[];
  sales: TripSale[];
  expenses: TripExpense[];
  expenseTotal: number;
};

type LocationOpt = {
  id: string; code: string; name: string; type: string;
  branchId: string | null; branchName: string | null; warehouseName: string | null; storefrontName: string | null;
};

type ProductOpt = { id: string; name: string; sku: string; retailPrice: number };

type OutreachStats = {
  activeTrips: number; activeRevenue: number; plannedTrips: number;
  cashInField: number; monthRevenue: number; monthSalesCount: number;
  monthUnits: number; monthExpenses: number; monthStart: string;
};

// Compact solid-gradient KPI card — the same visual language as the
// dashboard's StatCard (brand gradient, white text, decorative circles,
// icon chip, hover lift) sized for rows inside a trip dialog.
function MiniStat({ title, value, sub, icon, tone }: {
  title: string; value: React.ReactNode; sub?: React.ReactNode;
  icon?: React.ReactNode; tone: 'navy' | 'green' | 'gold' | 'rose' | 'teal' | 'sky' | 'slate';
}) {
  const solid: Record<string, string> = {
    navy: 'from-navy-600 to-navy-800',
    green: 'from-emerald-500 to-emerald-700',
    gold: 'from-gold-500 to-gold-700',
    rose: 'from-rose-500 to-rose-700',
    teal: 'from-teal-500 to-teal-700',
    sky: 'from-sky-500 to-sky-700',
    slate: 'from-slate-600 to-slate-800',
  };
  return (
    <div className={`group relative overflow-hidden rounded-xl bg-gradient-to-br ${solid[tone]} p-3 text-white shadow-md transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg`}>
      <div className="pointer-events-none absolute -right-4 -top-4 h-12 w-12 rounded-full bg-white/10" aria-hidden />
      <div className="pointer-events-none absolute -right-7 top-6 h-8 w-8 rounded-full bg-white/10" aria-hidden />
      <div className="relative flex items-start justify-between gap-1.5">
        <div className="min-w-0">
          <p className="text-[10px] text-white/80 font-medium uppercase tracking-wide truncate">{title}</p>
          <p className="text-base font-semibold mt-0.5 text-white tabular-nums">{value}</p>
          {sub && <p className="text-[10px] text-white/70 mt-0.5 truncate">{sub}</p>}
        </div>
        {icon && <div className="shrink-0 rounded-md bg-white/20 p-1.5 text-white transition-transform duration-300 group-hover:scale-110">{icon}</div>}
      </div>
    </div>
  );
}

// =====================================================================
// Module
// =====================================================================

export default function OutreachModule() {
  const { user, activeBranchId } = useApp();
  const canManage = can(user, 'outreach.manage');
  const [statusFilter, setStatusFilter] = useState('all');
  const list = useList<TripRow>('/api/outreach', {
    status: statusFilter === 'all' ? undefined : statusFilter,
    branchId: user?.branchId ? undefined : activeBranchId,
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [editTrip, setEditTrip] = useState<TripDetail | null>(null);
  const [repeatFrom, setRepeatFrom] = useState<TripDetail | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setSelectedId(null), []);

  // Program KPIs — trips out right now, month performance, cash riding in
  // the vans and running costs. Decorative: failures never block the list.
  const [stats, setStats] = useState<OutreachStats | null>(null);
  const statsBranchId = user?.branchId ? null : activeBranchId;
  const fetchStats = useCallback(() => {
    apiGet<OutreachStats>(`/api/outreach/stats${qs({ branchId: statsBranchId ?? undefined })}`)
      .then((s) => setStats(s))
      .catch(() => setStats(null));
  }, [statsBranchId]);
  useEffect(() => { fetchStats(); }, [fetchStats]);
  const refreshAll = () => { void list.refresh(); void fetchStats(); };

  const columns: Column<TripRow>[] = [
    { key: 'code', header: 'Trip #', render: (r) => (
      <div>
        <span className="font-medium">{r.code}</span>
        <p className="text-xs text-muted-foreground truncate max-w-[170px]">{r.destination}</p>
      </div>
    ) },
    { key: 'staff', header: 'Team', className: 'hidden sm:table-cell', render: (r) => (
      <div>
        <p className="truncate max-w-[130px]">{r.staffName}</p>
        {r.vehiclePlate && <p className="text-xs text-muted-foreground">{r.vehiclePlate}</p>}
      </div>
    ) },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'qty', header: 'Sold / Loaded', className: 'text-right', render: (r) => (
      <span className="tabular-nums">{formatQty(r.totalSold)} / {formatQty(r.totalLoaded)}</span>
    ) },
    { key: 'revenue', header: 'Revenue', className: 'text-right', render: (r) => (
      r.salesTotal > 0 ? <Money minor={r.salesTotal} /> : <span className="text-muted-foreground">—</span>
    ) },
    { key: 'created', header: 'Created', className: 'hidden md:table-cell', render: (r) => (
      <div className="text-muted-foreground">
        <p>{formatDate(r.createdAt, false)}</p>
        {r.departedAt && <p className="text-xs">out {formatDate(r.departedAt, false)}</p>}
      </div>
    ) },
  ];

  return (
    <div>
      <PageHeader
        title="Outreach & Field Sales"
        description="Take the shop to the people — load stock onto a trip, sell and deliver out there, track costs, reconcile on return."
      />

      {stats && (
        <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <StatCard
            title="Out in the Field" value={stats.activeTrips}
            sub={stats.activeRevenue > 0 ? `GHS ${(stats.activeRevenue / 100).toFixed(2)} sold so far` : `${stats.plannedTrips} planned`}
            icon={<Truck className="h-5 w-5" />} tone="navy"
          />
          <StatCard
            title="Field Revenue (month)" value={<Money minor={stats.monthRevenue} />}
            sub={`${stats.monthSalesCount} field sale${stats.monthSalesCount === 1 ? '' : 's'} · ${formatQty(stats.monthUnits)} units`}
            icon={<ShoppingBasket className="h-5 w-5" />} tone="gold"
          />
          <StatCard
            title="Cash in the Field" value={<Money minor={stats.cashInField} />}
            sub="float + takings, not yet counted"
            icon={<Wallet className="h-5 w-5" />} tone="rose"
          />
          <StatCard
            title="Trip Expenses (month)" value={<Money minor={stats.monthExpenses} />}
            sub="fuel · transport · tolls · meals"
            icon={<Fuel className="h-5 w-5" />} tone="teal"
          />
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by trip number or destination…" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[170px] bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {OUTREACH_STATUS.map((s) => <SelectItem key={s} value={s}>{s.toLowerCase()}</SelectItem>)}
          </SelectContent>
        </Select>
        {canManage && (
          <Button onClick={() => setCreateOpen(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> New trip
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={list.items} disablePagination pagination={list.pagination}
        loading={list.loading}
        onRowClick={(r) => setSelectedId(r.id)}
        empty={<EmptyState
          title="No outreach trips yet"
          description={list.q || statusFilter !== 'all' ? 'Try clearing the search or status filter.' : 'Create a trip to take stock out to customers.'}
          action={canManage && !(list.q || statusFilter !== 'all') && (
            <Button variant="outline" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New trip</Button>
          )}
        />}
      />

      <CreateTripDialog
        open={createOpen || !!editTrip || !!repeatFrom}
        onOpenChange={(o) => { setCreateOpen(o); if (!o) { setEditTrip(null); setRepeatFrom(null); } }}
        editTrip={editTrip}
        repeatFrom={repeatFrom}
        onCreated={refreshAll}
      />
      <TripDetailDialog
        tripId={selectedId}
        onClose={closeDetail}
        onChanged={refreshAll}
        onEdit={(t) => { setSelectedId(null); setEditTrip(t); }}
        onRepeat={(t) => { setSelectedId(null); setRepeatFrom(t); }}
      />
    </div>
  );
}

// =====================================================================
// Create / edit trip dialog (with live source stock)
// =====================================================================

type DraftLine = { key: number; productId: string; productName: string; sku: string; qty: number; stock: number | null; stockLoading: boolean };

function CreateTripDialog({ open, onOpenChange, editTrip, repeatFrom, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; editTrip?: TripDetail | null;
  repeatFrom?: TripDetail | null; onCreated: () => void;
}) {
  const { toast } = useToast();
  const { user, activeBranchId } = useApp();
  const branchId = user?.branchId ?? activeBranchId ?? '';
  const isEdit = !!editTrip;
  const isRepeat = !isEdit && !!repeatFrom;

  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [sourceLocationId, setSourceLocationId] = useState('');
  const [destination, setDestination] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [cashFloat, setCashFloat] = useState(0);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ key: 1, productId: '', productName: '', sku: '', qty: 1, stock: null, stockLoading: false }]);
  const keyRef = useRef(2);
  const [saving, setSaving] = useState(false);
  const linesRef = useRef<DraftLine[]>([]);
  linesRef.current = lines;

  const [productQ, setProductQ] = useState('');
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);

  const blankLine = (): DraftLine => ({ key: keyRef.current++, productId: '', productName: '', sku: '', qty: 1, stock: null, stockLoading: false });

  useEffect(() => {
    if (open) {
      if (!branchId) {
        toast({ title: 'Select a branch first', description: 'Choose which branch is sending this trip out.', variant: 'destructive' });
        onOpenChange(false);
        return;
      }
      apiGet<{ items: LocationOpt[] }>(`/api/warehouses/locations${qs({ branchId })}`)
        .then((d) => {
          const items = (d.items ?? []).filter((l) => l.branchId === branchId);
          setLocations(items);
          if (editTrip) {
            setSourceLocationId(editTrip.sourceLocation.id);
            setDestination(editTrip.destination);
            setVehiclePlate(editTrip.vehiclePlate ?? '');
            setCashFloat(editTrip.cashFloat);
            setNotes(editTrip.note ?? '');
            setLines(editTrip.lines.map((l) => ({ key: keyRef.current++, productId: l.productId, productName: l.productName, sku: l.sku, qty: l.qtyLoaded, stock: null, stockLoading: true })));
          } else if (isRepeat && repeatFrom) {
            // Repeat a previous run: same route, same load — a fresh PLANNED
            // trip the team can adjust before departing again.
            setSourceLocationId(repeatFrom.sourceLocation.id);
            setDestination(repeatFrom.destination);
            setVehiclePlate(repeatFrom.vehiclePlate ?? '');
            setCashFloat(repeatFrom.cashFloat);
            setNotes(repeatFrom.note ?? '');
            setLines(repeatFrom.lines.map((l) => ({ key: keyRef.current++, productId: l.productId, productName: l.productName, sku: l.sku, qty: l.qtyLoaded, stock: null, stockLoading: true })));
          } else if (items.length === 1) {
            setSourceLocationId(items[0].id);
          }
        })
        .catch(() => setLocations([]));
    } else {
      setSourceLocationId(''); setDestination(''); setVehiclePlate(''); setCashFloat(0); setNotes('');
      setLines([{ key: 1, productId: '', productName: '', sku: '', qty: 1, stock: null, stockLoading: false }]); keyRef.current = 2;
    }
  }, [open, editTrip, repeatFrom]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setProductsLoading(true);
    const t = setTimeout(async () => {
      try {
        const d = await apiGet<{ items: ProductOpt[] }>(`/api/products${qs({ pageSize: 200, active: 'true', q: productQ })}`);
        if (!cancelled) setProducts(d.items ?? []);
      } catch {
        if (!cancelled) setProducts([]);
      } finally {
        if (!cancelled) setProductsLoading(false);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [open, productQ]);

  const loadStock = useCallback(async (line: DraftLine): Promise<number | null> => {
    if (!line.productId || !sourceLocationId) return null;
    try {
      const d = await apiGet<{ items: { product: { id: string }; quantity: number; available: number }[] }>(
        `/api/inventory${qs({ locationId: sourceLocationId, q: line.sku, pageSize: 50 })}`
      );
      const row = d.items?.find((it) => it.product.id === line.productId);
      return row ? row.available : 0;
    } catch {
      return null;
    }
  }, [sourceLocationId]);

  useEffect(() => {
    if (!open || !sourceLocationId) return;
    let cancelled = false;
    (async () => {
      const current = linesRef.current;
      const withStock = await Promise.all(current.map(async (l) => {
        if (!l.productId) return l;
        const stock = await loadStock(l);
        return { ...l, stock, stockLoading: false };
      }));
      if (!cancelled) setLines(withStock);
    })();
    return () => { cancelled = true; };
  }, [open, sourceLocationId, loadStock]);

  const onPickProduct = (key: number, productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, productId, productName: p.name, sku: p.sku, stock: null, stockLoading: true } : l)));
    void (async () => {
      const stock = await loadStock({ key, productId, productName: p.name, sku: p.sku, qty: 1, stock: null, stockLoading: false });
      setLines((ls) => ls.map((l) => (l.key === key ? { ...l, stock, stockLoading: false } : l)));
    })();
  };

  const submit = async () => {
    if (!sourceLocationId) {
      toast({ title: 'Loading location required', description: 'Choose the branch location the stock leaves from.', variant: 'destructive' });
      return;
    }
    if (destination.trim().length < 2) {
      toast({ title: 'Destination required', description: 'Where is the team going? (e.g. "Tepa Market Day")', variant: 'destructive' });
      return;
    }
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (valid.length === 0) {
      toast({ title: 'No stock loaded', description: 'Add at least one product with a quantity.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        branchId,
        sourceLocationId,
        destination: destination.trim(),
        vehiclePlate: vehiclePlate.trim() || null,
        cashFloat: cashFloat || null,
        note: notes.trim() || null,
        lines: valid.map((l) => ({ productId: l.productId, qty: l.qty })),
      };
      if (isEdit && editTrip) {
        await apiPatch(`/api/outreach/${editTrip.id}`, payload);
        toast({ title: 'Trip updated', description: `${editTrip.code} is ready to depart.` });
      } else {
        const r = await apiPost<{ code: string }>('/api/outreach', payload);
        toast({ title: 'Trip created', description: `${r.code} is planned. Depart when the stock is loaded.` });
      }
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: 'Could not save the trip', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <>
      <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
      <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
        {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
        {isEdit ? 'Save changes' : 'Create trip'}
      </Button>
    </>
  );

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} size="xl"
      icon={<Route className="h-5 w-5" />} tone="navy"
      title={isEdit ? `Edit ${editTrip?.code}` : isRepeat ? `Repeat ${repeatFrom?.code}` : 'New outreach trip'}
      description={isEdit ? 'Adjust the plan. Stock has not left the branch yet.' : isRepeat ? `Same route and load as ${repeatFrom?.code} — a fresh trip. Check quantities before creating.` : 'Plan what stock the team takes out. Nothing leaves the branch until you depart.'}
      footer={footer}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Destination" required hint="Where the team is going — market, community, institution…">
            <Input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="e.g. Tepa Market Day" maxLength={120} />
          </Field>
          <Field label="Loading location" required hint="Branch location the stock leaves from.">
            <Select value={sourceLocationId || undefined} onValueChange={setSourceLocationId}>
              <SelectTrigger className="bg-background w-full" aria-label="Loading location"><SelectValue placeholder="Choose location…" /></SelectTrigger>
              <SelectContent>
                {locations.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}{l.storefrontName ? ` · ${l.storefrontName}` : ''}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Vehicle / registration" hint="Optional — helps identify the trip.">
            <Input value={vehiclePlate} onChange={(e) => setVehiclePlate(e.target.value)} placeholder="e.g. AS 1234-25" maxLength={30} />
          </Field>
          <Field label="Cash float (GHS)" hint="Change money handed to the team — reconciled at close.">
            <MoneyInput value={cashFloat} onChange={setCashFloat} placeholder="0.00" />
          </Field>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-medium">Stock to load</p>
            <span className="text-xs text-muted-foreground">
              {productsLoading ? 'searching…' : `${lines.filter((l) => l.productId).length} item(s)`}
            </span>
          </div>
          <div className="space-y-2">
            {lines.map((l) => (
              <div key={l.key} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                <div className="flex-1 min-w-0">
                  <Select value={l.productId || undefined} onValueChange={(v) => onPickProduct(l.key, v)}>
                    <SelectTrigger className="bg-background w-full" aria-label="Product">
                      <SelectValue placeholder={productsLoading ? 'Loading…' : 'Choose a product…'}>
                        {l.productName ? <span className="truncate">{l.productName}</span> : undefined}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <div className="p-2">
                        <Input
                          value={productQ} onChange={(e) => setProductQ(e.target.value)}
                          placeholder="Search products…" className="mb-1" autoFocus
                          onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
                        />
                      </div>
                      {products.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          <span className="truncate">{p.name}</span>
                          <span className="text-xs text-muted-foreground ml-1.5">{p.sku}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number" min={1} value={l.qty} aria-label={`Quantity for ${l.productName || 'product'}`}
                    onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: Math.max(0, parseInt(e.target.value || '0', 10)) } : x)))}
                    className="w-20 bg-background text-right"
                  />
                  <div className="text-xs w-[92px] text-right shrink-0">
                    {l.stockLoading && l.productId ? <span className="text-muted-foreground">checking…</span>
                      : l.productId && l.stock !== null ? (
                        <span className={l.qty > l.stock ? 'text-rose-600 font-medium' : 'text-muted-foreground'}>
                          {l.stock} in stock
                        </span>
                      ) : null}
                  </div>
                  <Button
                    variant="ghost" size="icon" aria-label="Remove item"
                    className="text-muted-foreground hover:text-rose-600 shrink-0"
                    onClick={() => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((x) => x.key !== l.key)))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => setLines((ls) => [...ls, blankLine()])}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Add item
          </Button>
        </div>

        <Field label="Notes" hint="Optional — instructions for the team.">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="e.g. Focus on baby care items; visit the clinic first…" maxLength={500} />
        </Field>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Trip detail — workspace (lines, field sales, lifecycle actions)
// =====================================================================

function TripDetailDialog({ tripId, onClose, onChanged, onEdit, onRepeat }: {
  tripId: string | null; onClose: () => void; onChanged: () => void;
  onEdit: (t: TripDetail) => void; onRepeat: (t: TripDetail) => void;
}) {
  const { user, org } = useApp();
  const canManage = can(user, 'outreach.manage');
  const canReconcile = can(user, 'outreach.reconcile');
  const { toast } = useToast();
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [departOpen, setDepartOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [saleOpen, setSaleOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);

  const load = useCallback(async () => {
    if (!tripId) { setTrip(null); return; }
    setLoading(true);
    try {
      setTrip(await apiGet<TripDetail>(`/api/outreach/${tripId}`));
    } catch (err) {
      toast({ title: 'Could not load the trip', description: errorMessage(err), variant: 'destructive' });
      onClose();
    } finally {
      setLoading(false);
    }
  }, [tripId, toast, onClose]);

  useEffect(() => { void load(); }, [load]);

  const afterAction = async (title: string, description: string) => {
    toast({ title, description });
    await load();
    onChanged();
  };

  const runAction = async (fn: () => Promise<unknown>, title: string, description: string) => {
    setBusy(true);
    try {
      await fn();
      await afterAction(title, description);
      return true;
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const t = trip;
  const ccy = org?.currencySymbol ?? 'GH₵';
  const totalUnits = t ? t.lines.reduce((s, l) => s + l.qtyLoaded, 0) : 0;
  const soldUnits = t ? t.lines.reduce((s, l) => s + l.qtySold, 0) : 0;
  const digital = t ? t.momoCollected + t.bankCollected + t.cardCollected : 0;
  const net = t ? t.salesTotal - t.expenseTotal : 0;

  // Chronological trip story: planned → departed → sales → returned → closed.
  // NOTE: this useMemo must run before the early return below — hooks must be
  // called in the same order on every render.
  const timeline = useMemo(() => {
    if (!t) return [];
    const evs: { title: string; detail: string; icon: React.ReactNode; tone: string }[] = [{
      title: 'Trip created',
      detail: `${formatDate(t.createdAt, true)} · planned for ${t.destination}`,
      icon: <Circle className="h-3 w-3" />, tone: 'bg-slate-400',
    }];
    if (t.departedAt) evs.push({
      title: 'Departed the branch',
      detail: `${formatDate(t.departedAt, true)} · stock left ${t.sourceLocation.name}`,
      icon: <Truck className="h-3 w-3" />, tone: 'bg-navy-600',
    });
    if (t.sales.length > 0) {
      const first = t.sales[t.sales.length - 1]; // API returns newest first
      const last = t.sales[0];
      evs.push({
        title: `${t.sales.length} field sale${t.sales.length === 1 ? '' : 's'} — ${ccy} ${(t.salesTotal / 100).toFixed(2)}`,
        detail: t.sales.length === 1
          ? formatDate(first.createdAt, true)
          : `${formatDate(first.createdAt, true)} → ${formatDate(last.createdAt, true)}`,
        icon: <ShoppingBasket className="h-3 w-3" />, tone: 'bg-emerald-600',
      });
    }
    if (t.returnedAt) evs.push({
      title: 'Stock returned home',
      detail: formatDate(t.returnedAt, true),
      icon: <PackageCheck className="h-3 w-3" />, tone: 'bg-sky-600',
    });
    if (t.completedAt) evs.push({
      title: 'Completed & reconciled',
      detail: t.cashVariance === null
        ? formatDate(t.completedAt, true)
        : `cash variance ${ccy} ${(t.cashVariance / 100).toFixed(2)}`,
      icon: <CheckCircle2 className="h-3 w-3" />,
      tone: t.cashVariance === 0 ? 'bg-emerald-600' : 'bg-gold-500',
    });
    if (t.status === 'CANCELLED') evs.push({
      title: 'Trip cancelled', detail: 'Nothing ever left the branch',
      icon: <XCircle className="h-3 w-3" />, tone: 'bg-rose-500',
    });
    return evs;
  }, [t, ccy]);

  if (!tripId) return null;

  const status = t?.status;

  const footer = t ? (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button variant="outline" onClick={onClose}>Close</Button>
      {t.status !== 'CANCELLED' && (
        <Button variant="outline" onClick={() => printSheet('manifest-print')} disabled={busy}>
          <Printer className="h-4 w-4 mr-1" /> Print manifest
        </Button>
      )}
      {status === 'PLANNED' && canManage && (
        <>
          <Button variant="outline" onClick={() => onEdit(t)}><RefreshCw className="h-4 w-4 mr-1" /> Edit</Button>
          <Button
            variant="outline" className="text-rose-600 hover:text-rose-700"
            onClick={() => setCancelOpen(true)} disabled={busy}
          >
            <XCircle className="h-4 w-4 mr-1" /> Cancel trip
          </Button>
          <Button onClick={() => setDepartOpen(true)} disabled={busy} className="bg-navy-800 hover:bg-navy-900 text-white">
            <Truck className="h-4 w-4 mr-1" /> Depart now
          </Button>
        </>
      )}
      {status === 'ACTIVE' && canManage && (
        <>
          <Button variant="outline" onClick={() => setReturnOpen(true)} disabled={busy}>
            <PackageCheck className="h-4 w-4 mr-1" /> Return stock
          </Button>
          <Button onClick={() => setSaleOpen(true)} disabled={busy} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <ShoppingBasket className="h-4 w-4 mr-1" /> New field sale
          </Button>
        </>
      )}
      {status === 'RETURNED' && canReconcile && (
        <Button onClick={() => setCompleteOpen(true)} disabled={busy}>
          <CheckCircle2 className="h-4 w-4 mr-1" /> Complete &amp; reconcile
        </Button>
      )}
      {canManage && ['RETURNED', 'COMPLETED', 'CANCELLED'].includes(t.status) && (
        <Button variant="outline" onClick={() => onRepeat(t)}>
          <Repeat className="h-4 w-4 mr-1" /> Repeat trip
        </Button>
      )}
    </div>
  ) : null;

  return (
    <>
      <FormDialog
        open={!!tripId} onOpenChange={(o) => { if (!o) onClose(); }} size="2xl"
        icon={<Route className="h-5 w-5" />} tone="navy"
        title={t ? `Trip ${t.code} — ${t.destination}` : 'Outreach trip'}
        description={t ? `${t.staff.name} · from ${t.sourceLocation.name}${t.vehiclePlate ? ` · ${t.vehiclePlate}` : ''}` : undefined}
        footer={footer}
      >
        {loading || !t ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Loading trip…</div>
        ) : (
          <div className="space-y-4">
            {/* Status + reconciliation banner */}
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={t.status} />
              {t.status === 'PLANNED' && <Badge2 tone="amber">Stock still at the branch — nothing has left yet</Badge2>}
              {t.status === 'ACTIVE' && <Badge2 tone="green">Out in the field</Badge2>}
              {t.status === 'RETURNED' && <Badge2 tone="navy">Stock is home — awaiting reconciliation</Badge2>}
              {t.status === 'COMPLETED' && (
                <Badge2 tone={t.cashVariance === 0 ? 'green' : t.cashVariance !== null ? 'rose' : 'slate'}>
                  {t.cashVariance === null ? 'closed' : t.cashVariance === 0 ? 'cash balanced' : `cash variance ${(t.cashVariance / 100).toFixed(2)}`}
                </Badge2>
              )}
            </div>

            {/* KPI row — same colored cards as the main dashboard */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              <MiniStat
                title="Revenue" value={`${ccy} ${(t.salesTotal / 100).toFixed(2)}`}
                sub={`${t.salesCount} field sale${t.salesCount === 1 ? '' : 's'}`}
                icon={<ShoppingBasket className="h-4 w-4" />} tone="navy"
              />
              <MiniStat
                title="Cash collected" value={`${ccy} ${(t.cashCollected / 100).toFixed(2)}`}
                sub={`float ${ccy} ${(t.cashFloat / 100).toFixed(2)}`}
                icon={<Banknote className="h-4 w-4" />} tone="gold"
              />
              <MiniStat
                title="Digital" value={`${ccy} ${(digital / 100).toFixed(2)}`}
                sub="momo · bank · card"
                icon={<Smartphone className="h-4 w-4" />} tone="sky"
              />
              <MiniStat
                title="Units sold" value={soldUnits}
                sub={`of ${totalUnits} loaded`}
                icon={<PackageCheck className="h-4 w-4" />} tone="green"
              />
              <MiniStat
                title="Net after costs" value={`${ccy} ${(net / 100).toFixed(2)}`}
                sub={`revenue − ${ccy} ${(t.expenseTotal / 100).toFixed(2)} costs`}
                icon={<TrendingUp className="h-4 w-4" />} tone={net >= 0 ? 'teal' : 'rose'}
              />
            </div>

            {/* Loaded stock */}
            <div>
              <p className="text-sm font-medium mb-2">Stock on this trip</p>
              <div className="border rounded-xl overflow-hidden">
                <div className="overflow-auto max-h-64" style={{ scrollbarWidth: 'thin' }}>
                  <table className="w-full text-sm">
                    <thead className="thead-brand sticky top-0 z-10">
                      <tr>
                        <th className="text-left font-medium p-2.5">Product</th>
                        <th className="text-right font-medium p-2.5">Loaded</th>
                        <th className="text-right font-medium p-2.5">Sold</th>
                        <th className="text-right font-medium p-2.5">Left</th>
                        {(t.status === 'RETURNED' || t.status === 'COMPLETED') && <th className="text-right font-medium p-2.5">Returned</th>}
                        {(t.status === 'RETURNED' || t.status === 'COMPLETED') && <th className="text-right font-medium p-2.5">Damage</th>}
                        <th className="text-right font-medium p-2.5 hidden sm:table-cell">Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.lines.map((l) => (
                        <tr key={l.id} className="border-t">
                          <td className="p-2.5">
                            <p className="truncate max-w-[200px]">{l.productName}</p>
                            <p className="text-xs text-muted-foreground">{l.sku}</p>
                          </td>
                          <td className="p-2.5 text-right tabular-nums">{l.qtyLoaded}</td>
                          <td className="p-2.5 text-right tabular-nums">{l.qtySold}</td>
                          <td className="p-2.5 text-right tabular-nums font-medium">{l.qtyRemaining}</td>
                          {(t.status === 'RETURNED' || t.status === 'COMPLETED') && <td className="p-2.5 text-right tabular-nums">{l.qtyReturned}</td>}
                          {(t.status === 'RETURNED' || t.status === 'COMPLETED') && <td className="p-2.5 text-right tabular-nums">{l.qtyDamaged > 0 ? <span className="text-rose-600">{l.qtyDamaged}</span> : '—'}</td>}
                          <td className="p-2.5 text-right tabular-nums hidden sm:table-cell"><Money minor={l.unitPrice} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Field sales */}
            <div>
              <p className="text-sm font-medium mb-2">Field sales</p>
              {t.sales.length === 0 ? (
                <p className="text-sm text-muted-foreground border rounded-xl p-4">
                  No sales recorded yet. {t.status === 'ACTIVE' ? 'Tap “New field sale” as you sell out there.' : ''}
                </p>
              ) : (
                <div className="border rounded-xl overflow-hidden">
                  <div className="overflow-auto max-h-56" style={{ scrollbarWidth: 'thin' }}>
                    <table className="w-full text-sm">
                      <thead className="thead-brand sticky top-0 z-10">
                        <tr>
                          <th className="text-left font-medium p-2.5">Receipt</th>
                          <th className="text-left font-medium p-2.5 hidden sm:table-cell">Customer / place</th>
                          <th className="text-left font-medium p-2.5">Payment</th>
                          <th className="text-right font-medium p-2.5">Total</th>
                          <th className="text-right font-medium p-2.5 hidden sm:table-cell">Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.sales.map((s) => (
                          <tr key={s.id} className="border-t">
                            <td className="p-2.5 font-medium">{s.code}</td>
                            <td className="p-2.5 hidden sm:table-cell text-muted-foreground"><span className="truncate block max-w-[220px]">{s.note ?? '—'}</span></td>
                            <td className="p-2.5">{s.payments.map((p) => p.method).join(', ').toLowerCase()}</td>
                            <td className="p-2.5 text-right tabular-nums"><Money minor={s.total} /></td>
                            <td className="p-2.5 text-right text-muted-foreground hidden sm:table-cell">{formatDate(s.createdAt, true)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Trip expenses */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-sm font-medium flex items-center gap-1.5">
                  <Fuel className="h-4 w-4 text-muted-foreground" aria-hidden /> Trip expenses
                  {t.expenseTotal > 0 && <Badge2 tone="amber">{ccy} {(t.expenseTotal / 100).toFixed(2)}</Badge2>}
                </p>
                {canManage && t.status !== 'CANCELLED' && (
                  <Button variant="outline" size="sm" onClick={() => setExpenseOpen(true)}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add expense
                  </Button>
                )}
              </div>
              {t.expenses.length === 0 ? (
                <p className="text-sm text-muted-foreground border rounded-xl p-4">
                  No running costs recorded yet.{t.status === 'ACTIVE' ? ' Log fuel, transport and meals as you go — they are deducted from the trip revenue.' : ''}
                </p>
              ) : (
                <div className="border rounded-xl overflow-hidden">
                  <div className="overflow-auto max-h-48" style={{ scrollbarWidth: 'thin' }}>
                    <table className="w-full text-sm">
                      <thead className="thead-brand sticky top-0 z-10">
                        <tr>
                          <th className="text-left font-medium p-2.5">Category</th>
                          <th className="text-left font-medium p-2.5 hidden sm:table-cell">Note</th>
                          <th className="text-right font-medium p-2.5">Amount</th>
                          <th className="text-right font-medium p-2.5 hidden md:table-cell">Recorded</th>
                          {canManage && t.status !== 'CANCELLED' && <th className="w-10 p-2.5" aria-label="Remove" />}
                        </tr>
                      </thead>
                      <tbody>
                        {t.expenses.map((e) => (
                          <tr key={e.id} className="border-t">
                            <td className="p-2.5"><Badge2 tone="gold">{e.category.toLowerCase()}</Badge2></td>
                            <td className="p-2.5 text-muted-foreground hidden sm:table-cell"><span className="truncate block max-w-[200px]">{e.note ?? '—'}</span></td>
                            <td className="p-2.5 text-right tabular-nums font-medium"><Money minor={e.amount} /></td>
                            <td className="p-2.5 text-right text-muted-foreground hidden md:table-cell">{e.recordedBy} · {formatDate(e.createdAt, true)}</td>
                            {canManage && t.status !== 'CANCELLED' && (
                              <td className="p-2.5 text-right">
                                <Button
                                  variant="ghost" size="icon" aria-label={`Remove ${e.category} expense`}
                                  className="text-muted-foreground hover:text-rose-600"
                                  disabled={busy}
                                  onClick={() => runAction(
                                    () => apiDelete(`/api/outreach/${t.id}/expense?expenseId=${e.id}`),
                                    'Expense removed', `${e.category.toLowerCase()} — ${ccy} ${(e.amount / 100).toFixed(2)} deleted.`,
                                  )}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Timeline */}
            <div>
              <p className="text-sm font-medium mb-2 flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-muted-foreground" aria-hidden /> Trip timeline
              </p>
              <ol className="relative border-l-2 border-muted ml-2 space-y-4">
                {timeline.map((ev, i) => (
                  <li key={i} className="ml-4 relative">
                    <span
                      className={`absolute -left-[26px] top-0 flex h-5 w-5 items-center justify-center rounded-full text-white ${ev.tone}`}
                      aria-hidden
                    >
                      {ev.icon}
                    </span>
                    <p className="text-sm font-medium leading-5">{ev.title}</p>
                    <p className="text-xs text-muted-foreground">{ev.detail}</p>
                  </li>
                ))}
              </ol>
            </div>

            {t.note && (
              <div className="text-sm rounded-lg border bg-muted/40 p-3">
                <span className="font-medium">Notes: </span><span className="text-muted-foreground">{t.note}</span>
              </div>
            )}

            {/* Hidden A4 packing manifest — printed alone via printSheet().
                Branded masthead (official emblem), meta grid, zebra stock table,
                totals + float summary, signature block, KINGSTECH footer. */}
            <div id="manifest-print" className="print-sheet absolute left-[-10000px] top-0 w-[794px] bg-white text-slate-900 p-2" aria-hidden>
              {/* Masthead — official emblem + organization identity + trip code */}
              <div className="flex items-center gap-4 border-b-4 border-double border-slate-800 pb-3">
                <div className="h-[72px] w-[104px] shrink-0 rounded-md border border-slate-300 bg-white p-1.5">
                  {/* loading="eager" — the sheet is parked off-screen, so a lazy
                      image is never fetched and the logo printed blank. */}
                  <Image
                    src="/brand/logo-emblem-640.png"
                    alt={org?.name ?? 'Repent Enterprise'}
                    width={640} height={370}
                    loading="eager"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xl font-extrabold uppercase tracking-wide leading-tight">{org?.name ?? 'Repent Enterprise'}</p>
                  <p className="text-sm font-semibold text-slate-700">Outreach Packing &amp; Loading Manifest</p>
                  <p className="text-xs text-slate-500">Prepared for the field team — verify every line before departure and on return.</p>
                </div>
                <div className="shrink-0 text-right border-l-2 border-slate-300 pl-4">
                  <p className="text-2xl font-bold tracking-tight leading-none">{t.code}</p>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mt-1">
                    {{ PLANNED: 'Planned', ACTIVE: 'Out in the field', RETURNED: 'Returned', COMPLETED: 'Completed', CANCELLED: 'Cancelled' }[t.status] ?? t.status}
                  </p>
                </div>
              </div>

              {/* Trip meta grid */}
              <div className="grid grid-cols-3 gap-x-6 gap-y-1.5 border-b-2 border-slate-800 py-2.5">
                {([
                  ['Destination', t.destination],
                  ['Vehicle', t.vehiclePlate ?? '—'],
                  ['Team', t.staff.name],
                  ['Loading from', t.sourceLocation.name],
                  ['Created', formatDate(t.createdAt, true)],
                  ['Cash float handed over', `${ccy} ${(t.cashFloat / 100).toFixed(2)}`],
                ] as [string, string][]).map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
                    <p className="text-[12px] font-medium truncate">{value}</p>
                  </div>
                ))}
              </div>

              {/* Stock lines — zebra rows, print-safe light header */}
              <table className="w-full text-[11px] mt-3 border-collapse">
                <thead>
                  <tr className="bg-slate-200 border-y-2 border-slate-800">
                    <th className="px-1.5 py-1.5 font-bold text-left w-8">#</th>
                    <th className="px-1.5 py-1.5 font-bold text-left">Product</th>
                    <th className="px-1.5 py-1.5 font-bold text-left">SKU</th>
                    <th className="px-1.5 py-1.5 font-bold text-right">Qty loaded</th>
                    <th className="px-1.5 py-1.5 font-bold text-right">Unit price</th>
                    <th className="px-1.5 py-1.5 font-bold text-right">Line value</th>
                  </tr>
                </thead>
                <tbody>
                  {t.lines.map((l, i) => (
                    <tr key={l.id} className="border-b border-slate-200 odd:bg-slate-50">
                      <td className="px-1.5 py-1.5">{i + 1}</td>
                      <td className="px-1.5 py-1.5">{l.productName}</td>
                      <td className="px-1.5 py-1.5">{l.sku}</td>
                      <td className="px-1.5 py-1.5 text-right tabular-nums font-medium">{l.qtyLoaded}</td>
                      <td className="px-1.5 py-1.5 text-right tabular-nums">{ccy} {(l.unitPrice / 100).toFixed(2)}</td>
                      <td className="px-1.5 py-1.5 text-right tabular-nums">{ccy} {(l.unitPrice * l.qtyLoaded / 100).toFixed(2)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-800 font-bold bg-slate-100">
                    <td className="px-1.5 py-1.5" colSpan={3}>TOTAL LOADED</td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">{totalUnits}</td>
                    <td className="px-1.5 py-1.5" />
                    <td className="px-1.5 py-1.5 text-right tabular-nums">{ccy} {(t.lines.reduce((s, l) => s + l.unitPrice * l.qtyLoaded, 0) / 100).toFixed(2)}</td>
                  </tr>
                </tbody>
              </table>

              {/* Summary — note + float on the left, load value box on the right */}
              <div className="flex items-start justify-between gap-6 mt-3">
                <div className="min-w-0 flex-1 text-[11px] leading-relaxed">
                  <p><span className="font-semibold">Notes: </span>{t.note ?? '—'}</p>
                  <p className="text-slate-600">The team carries the cash float above; all takings and unsold stock must be
                    returned to {t.sourceLocation.name} and reconciled on the trip record.</p>
                </div>
                <div className="shrink-0 border-2 border-slate-800 rounded-md px-4 py-2 text-[11px]">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">Total load value</p>
                  <p className="text-lg font-bold tabular-nums leading-tight">{ccy} {(t.lines.reduce((s, l) => s + l.unitPrice * l.qtyLoaded, 0) / 100).toFixed(2)}</p>
                </div>
              </div>

              {/* Signatures */}
              <div className="flex gap-12 mt-14">
                {['Team lead (received the load)', 'Checked by (manager)', 'Reconciled by (on return)'].map((label) => (
                  <div key={label} className="flex-1">
                    <div className="border-t border-slate-800 pt-1 flex items-baseline justify-between">
                      <span className="text-[11px]">{label}</span>
                      <span className="text-[10px] text-slate-500">date</span>
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-[10px] text-slate-500 mt-4 pt-2 border-t border-slate-300">
                Printed {formatDate(new Date().toISOString(), true)} by Repent Enterprise POS · Developed and Powered by KINGSTECH PLC
              </p>
            </div>
          </div>
        )}
      </FormDialog>

      {/* Confirmations + sub-dialogs */}
      {t && (
        <>
          <ConfirmDialog
            open={departOpen} onOpenChange={setDepartOpen}
            title={`Depart ${t.code}?`}
            description={`${t.lines.length} product line(s) will leave ${t.sourceLocation.name} and travel to ${t.destination}. The stock is recorded as out on outreach until you return it.`}
            confirmLabel="Depart now"
            onConfirm={async () => { await runAction(
              () => apiPost(`/api/outreach/${t.id}/depart`),
              'Trip departed', `${t.code} is now out in the field — sell well!`,
            ); }}
          />
          <ConfirmDialog
            open={cancelOpen} onOpenChange={setCancelOpen}
            title={`Cancel ${t.code}?`}
            description="This trip has not departed, so no stock has moved. The trip is kept for your records."
            confirmLabel="Cancel trip" destructive
            onConfirm={async () => { await runAction(
              () => apiDelete(`/api/outreach/${t.id}`),
              'Trip cancelled', `${t.code} was cancelled.`,
            ); }}
          />
          <FieldSaleDialog
            trip={t} open={saleOpen} onOpenChange={setSaleOpen}
            onDone={(code, total) => afterAction('Field sale recorded', `${code} — GHS ${(total / 100).toFixed(2)}`)}
          />
          <ReturnStockDialog
            trip={t} open={returnOpen} onOpenChange={setReturnOpen}
            onDone={(returned, damaged) => afterAction('Stock returned', `${returned} unit(s) back in stock${damaged > 0 ? `, ${damaged} written off` : ''}.`)}
          />
          <ExpenseDialog
            trip={t} open={expenseOpen} onOpenChange={setExpenseOpen}
            onDone={(category, amount) => afterAction('Expense recorded', `${category} — ${ccy} ${(amount / 100).toFixed(2)} added to ${t.code}.`)}
          />
          <CompleteDialog
            trip={t} open={completeOpen} onOpenChange={setCompleteOpen}
            onDone={(r) => afterAction('Trip completed', `${r.code} closed · revenue GHS ${(r.salesTotal / 100).toFixed(2)}${r.cashVariance !== null && r.cashVariance !== 0 ? ` · cash variance GHS ${(r.cashVariance / 100).toFixed(2)}` : ''}`)}
          />
        </>
      )}
    </>
  );
}

// =====================================================================
// Field sale dialog — cart of the trip's remaining stock
// =====================================================================

type SaleDraft = { lineId: string; name: string; sku: string; remaining: number; qty: number; unitPrice: number };

function FieldSaleDialog({ trip, open, onOpenChange, onDone }: {
  trip: TripDetail; open: boolean; onOpenChange: (o: boolean) => void;
  onDone: (code: string, total: number) => void;
}) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<SaleDraft[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const [method, setMethod] = useState('CASH');
  const [amount, setAmount] = useState(0);
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDrafts(trip.lines
        .filter((l) => l.qtyRemaining > 0)
        .map((l) => ({ lineId: l.id, name: l.productName, sku: l.sku, remaining: l.qtyRemaining, qty: 0, unitPrice: l.unitPrice })));
      setCustomerName(''); setCustomerPhone(''); setLocation(''); setNote('');
      setMethod('CASH'); setAmount(0); setReference('');
    }
  }, [open, trip]);

  const total = useMemo(() => drafts.reduce((s, d) => s + d.qty * d.unitPrice, 0), [drafts]);
  const totalQty = useMemo(() => drafts.reduce((s, d) => s + d.qty, 0), [drafts]);

  useEffect(() => {
    // Non-cash payments must match exactly; cash syncs to the total too until edited.
    if (method !== 'CASH') setAmount(total);
  }, [total, method]);

  const changeDue = method === 'CASH' ? Math.max(0, amount - total) : 0;
  const cashShort = method === 'CASH' && total > 0 && amount < total;

  const submit = async () => {
    const chosen = drafts.filter((d) => d.qty > 0);
    if (chosen.length === 0) {
      toast({ title: 'Nothing to sell', description: 'Set the quantity for at least one item.', variant: 'destructive' });
      return;
    }
    if (cashShort) {
      toast({ title: 'Cash is short', description: 'Cash received must cover the total — the balance is your change to give.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const r = await apiPost<{ code: string; total: number }>(`/api/outreach/${trip.id}/sale`, {
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
        location: location.trim() || null,
        note: note.trim() || null,
        lines: chosen.map((d) => ({ tripLineId: d.lineId, qty: d.qty, unitPrice: d.unitPrice })),
        payment: { method, amount, reference: reference.trim() || null },
      });
      onOpenChange(false);
      onDone(r.code, r.total);
    } catch (err) {
      toast({ title: 'Sale failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} size="xl"
      icon={<ShoppingBasket className="h-5 w-5" />} tone="green"
      title={`Field sale — ${trip.code}`}
      description="Sell from what is on the van. Prices can be adjusted for the field."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || totalQty === 0} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Complete sale — GHS {(total / 100).toFixed(2)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="border rounded-xl overflow-hidden">
          <div className="overflow-auto max-h-64" style={{ scrollbarWidth: 'thin' }}>
            <table className="w-full text-sm">
              <thead className="thead-brand sticky top-0 z-10">
                <tr>
                  <th className="text-left font-medium p-2.5">Item</th>
                  <th className="text-right font-medium p-2.5">Left</th>
                  <th className="text-right font-medium p-2.5">Qty</th>
                  <th className="text-right font-medium p-2.5">Unit price</th>
                  <th className="text-right font-medium p-2.5">Line total</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d) => (
                  <tr key={d.lineId} className="border-t">
                    <td className="p-2.5">
                      <p className="truncate max-w-[180px]">{d.name}</p>
                      <p className="text-xs text-muted-foreground">{d.sku}</p>
                    </td>
                    <td className="p-2.5 text-right tabular-nums text-muted-foreground">{d.remaining}</td>
                    <td className="p-2.5 text-right">
                      <div className="inline-flex items-center rounded-md border bg-background overflow-hidden">
                        <button
                          type="button" aria-label={`Decrease ${d.name}`}
                          className="px-2 py-1 hover:bg-muted disabled:opacity-30"
                          disabled={d.qty <= 0}
                          onClick={() => setDrafts((ds) => ds.map((x) => (x.lineId === d.lineId ? { ...x, qty: Math.max(0, x.qty - 1) } : x)))}
                        >−</button>
                        <input
                          aria-label={`Quantity of ${d.name}`}
                          className="w-12 py-1 text-center tabular-nums outline-none bg-transparent"
                          inputMode="numeric" value={d.qty}
                          onChange={(e) => {
                            const v = Math.max(0, Math.min(d.remaining, parseInt(e.target.value || '0', 10) || 0));
                            setDrafts((ds) => ds.map((x) => (x.lineId === d.lineId ? { ...x, qty: v } : x)));
                          }}
                        />
                        <button
                          type="button" aria-label={`Increase ${d.name}`}
                          className="px-2 py-1 hover:bg-muted disabled:opacity-30"
                          disabled={d.qty >= d.remaining}
                          onClick={() => setDrafts((ds) => ds.map((x) => (x.lineId === d.lineId ? { ...x, qty: Math.min(x.remaining, x.qty + 1) } : x)))}
                        >+</button>
                      </div>
                    </td>
                    <td className="p-2.5 text-right">
                      <MoneyInput
                        value={d.unitPrice} placeholder="0.00"
                        onChange={(minor) => setDrafts((ds) => ds.map((x) => (x.lineId === d.lineId ? { ...x, unitPrice: minor } : x)))}
                        className="w-24 text-right bg-background"
                      />
                    </td>
                    <td className="p-2.5 text-right tabular-nums font-medium">{d.qty > 0 ? <Money minor={d.qty * d.unitPrice} /> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Customer name">
            <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Optional" maxLength={120} />
          </Field>
          <Field label="Phone">
            <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Optional" maxLength={30} inputMode="tel" />
          </Field>
          <Field label="Sale location">
            <div className="relative">
              <MapPin className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden />
              <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. House 12, Ahensan" maxLength={160} className="pl-8" />
            </div>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <Field label="Payment method">
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className="bg-background w-full" aria-label="Payment method"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="CASH">Cash</SelectItem>
                <SelectItem value="MOMO">Mobile money</SelectItem>
                <SelectItem value="BANK">Bank transfer</SelectItem>
                <SelectItem value="CARD">Card</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field
            label={method === 'CASH' ? 'Cash received (GHS)' : 'Amount (GHS)'}
            hint={method === 'CASH' ? (cashShort ? 'Received is short of the total!' : `Change to give: GHS ${(changeDue / 100).toFixed(2)}`) : 'Must match the sale total.'}
          >
            <MoneyInput value={amount} onChange={setAmount} placeholder="0.00" />
          </Field>
          {method !== 'CASH' && (
            <Field label="Reference" hint="Transaction ID / momo reference.">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" maxLength={120} />
            </Field>
          )}
          <Field label="Note">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" maxLength={400} />
          </Field>
        </div>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Return stock dialog
// =====================================================================

type ReturnDraft = { lineId: string; name: string; unsold: number; returned: number; damaged: number };

function ReturnStockDialog({ trip, open, onOpenChange, onDone }: {
  trip: TripDetail; open: boolean; onOpenChange: (o: boolean) => void;
  onDone: (returned: number, damaged: number) => void;
}) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<ReturnDraft[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDrafts(trip.lines
        .filter((l) => l.qtyRemaining > 0 || l.qtySold < l.qtyLoaded)
        .map((l) => ({ lineId: l.id, name: l.productName, unsold: l.qtyRemaining, returned: l.qtyRemaining, damaged: 0 })));
      setNote('');
    }
  }, [open, trip]);

  const totalReturned = drafts.reduce((s, d) => s + d.returned, 0);
  const totalDamaged = drafts.reduce((s, d) => s + d.damaged, 0);

  const submit = async () => {
    const over = drafts.find((d) => d.returned + d.damaged > d.unsold);
    if (over) {
      toast({ title: 'Too many units', description: `${over.name}: only ${over.unsold} unsold.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const r = await apiPost<{ totalReturned: number; totalDamaged: number }>(`/api/outreach/${trip.id}/return`, {
        lines: drafts.map((d) => ({ tripLineId: d.lineId, qtyReturned: d.returned, qtyDamaged: d.damaged })),
        note: note.trim() || null,
      });
      onOpenChange(false);
      onDone(r.totalReturned, r.totalDamaged);
    } catch (err) {
      toast({ title: 'Return failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} size="xl"
      icon={<PackageCheck className="h-5 w-5" />} tone="navy"
      title={`Return stock — ${trip.code}`}
      description="Count what is coming home. Unsold units go back into stock; damaged or lost goods are written off."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Confirm return ({totalReturned} back · {totalDamaged} off)
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="border rounded-xl overflow-hidden">
          <div className="overflow-auto max-h-72" style={{ scrollbarWidth: 'thin' }}>
            <table className="w-full text-sm">
              <thead className="thead-brand sticky top-0 z-10">
                <tr>
                  <th className="text-left font-medium p-2.5">Product</th>
                  <th className="text-right font-medium p-2.5">Sold</th>
                  <th className="text-right font-medium p-2.5">Unsold</th>
                  <th className="text-right font-medium p-2.5">Back to stock</th>
                  <th className="text-right font-medium p-2.5">Damaged / lost</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d) => (
                  <tr key={d.lineId} className="border-t">
                    <td className="p-2.5"><span className="truncate block max-w-[200px]">{d.name}</span></td>
                    <td className="p-2.5 text-right tabular-nums text-muted-foreground">{trip.lines.find((l) => l.id === d.lineId)?.qtySold ?? 0}</td>
                    <td className="p-2.5 text-right tabular-nums font-medium">{d.unsold}</td>
                    <td className="p-2.5 text-right">
                      <Input
                        type="number" min={0} max={d.unsold} value={d.returned}
                        aria-label={`Units of ${d.name} back to stock`}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(d.unsold, parseInt(e.target.value || '0', 10) || 0));
                          setDrafts((ds) => ds.map((x) => (x.lineId === d.lineId ? { ...x, returned: v } : x)));
                        }}
                        className="w-20 bg-background text-right"
                      />
                    </td>
                    <td className="p-2.5 text-right">
                      <Input
                        type="number" min={0} max={d.unsold} value={d.damaged}
                        aria-label={`Units of ${d.name} damaged`}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(d.unsold, parseInt(e.target.value || '0', 10) || 0));
                          setDrafts((ds) => ds.map((x) => {
                            if (x.lineId !== d.lineId) return x;
                            const damaged = v;
                            return { ...x, damaged, returned: Math.min(x.returned, d.unsold - damaged) };
                          }));
                        }}
                        className="w-20 bg-background text-right"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <Field label="Note" hint="Optional — what happened on the road?">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={400} placeholder="e.g. Two bags torn in the rain" />
        </Field>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Trip expense dialog — running costs on the road
// =====================================================================

const EXPENSE_CATEGORIES = [
  { value: 'FUEL', label: 'Fuel' },
  { value: 'TRANSPORT', label: 'Transport / trotro' },
  { value: 'TOLLS', label: 'Tolls & fares' },
  { value: 'MEALS', label: 'Meals & refreshment' },
  { value: 'AIRTIME', label: 'Airtime / data' },
  { value: 'OTHER', label: 'Other' },
] as const;

function ExpenseDialog({ trip, open, onOpenChange, onDone }: {
  trip: TripDetail; open: boolean; onOpenChange: (o: boolean) => void;
  onDone: (category: string, amount: number) => void;
}) {
  const { toast } = useToast();
  const [category, setCategory] = useState('FUEL');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setCategory('FUEL'); setAmount(0); setNote(''); }
  }, [open]);

  const submit = async () => {
    if (amount <= 0) {
      toast({ title: 'Amount required', description: 'How much was spent?', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await apiPost(`/api/outreach/${trip.id}/expense`, {
        category, amount, note: note.trim() || null,
      });
      onOpenChange(false);
      onDone(EXPENSE_CATEGORIES.find((c) => c.value === category)?.label ?? category, amount);
    } catch (err) {
      toast({ title: 'Could not record the expense', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} size="md"
      icon={<Fuel className="h-5 w-5" />} tone="gold"
      title={`Add expense — ${trip.code}`}
      description="Running costs on the road: fuel, transport, tolls, meals… deducted from the trip revenue."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Record expense — GHS {(amount / 100).toFixed(2)}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Category" required>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="bg-background w-full" aria-label="Expense category"><SelectValue /></SelectTrigger>
              <SelectContent>
                {EXPENSE_CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Amount (GHS)" required hint="What was actually spent.">
            <MoneyInput value={amount} onChange={setAmount} placeholder="0.00" />
          </Field>
        </div>
        <Field label="Note" hint="Optional — where / what for.">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Fuel at Tepa filling station" />
        </Field>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Complete & reconcile dialog
// =====================================================================

function CompleteDialog({ trip, open, onOpenChange, onDone }: {
  trip: TripDetail; open: boolean; onOpenChange: (o: boolean) => void;
  onDone: (r: { code: string; salesTotal: number; cashVariance: number | null }) => void;
}) {
  const { toast } = useToast();
  const expected = trip.cashFloat + trip.cashCollected;
  const [counted, setCounted] = useState(0);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setCounted(expected); setNote(''); }
  }, [open, expected]);

  const variance = counted - expected;

  const submit = async () => {
    setSaving(true);
    try {
      const r = await apiPost<{ code: string; salesTotal: number; cashVariance: number | null }>(`/api/outreach/${trip.id}/complete`, {
        cashCounted: counted,
        note: note.trim() || null,
      });
      onOpenChange(false);
      onDone(r);
    } catch (err) {
      toast({ title: 'Could not complete the trip', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} size="md"
      icon={<CheckCircle2 className="h-5 w-5" />} tone="gold"
      title={`Complete ${trip.code}`}
      description="Count the cash the team brings home and close the trip."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            Complete trip
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          <MiniStat
            title="Cash expected" value={`GHS ${(expected / 100).toFixed(2)}`}
            sub="float + takings" icon={<Banknote className="h-4 w-4" />} tone="navy"
          />
          <MiniStat
            title="Counted" value={`GHS ${(counted / 100).toFixed(2)}`}
            sub="what you have" icon={<Wallet className="h-4 w-4" />} tone="gold"
          />
          <MiniStat
            title="Variance" value={`GHS ${(variance / 100).toFixed(2)}`}
            sub={variance === 0 ? 'balanced' : variance > 0 ? 'over — investigate' : 'short — investigate'}
            icon={variance === 0 ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            tone={variance === 0 ? 'green' : variance > 0 ? 'teal' : 'rose'}
          />
        </div>
        <Field label="Counted cash (GHS)" hint="Float plus field cash takings, physically counted.">
          <MoneyInput value={counted} onChange={setCounted} placeholder="0.00" />
        </Field>
        <Field label="Reconciliation note" hint="Optional — explain any variance.">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={400} placeholder="e.g. GHS 5 short — transporter tip, per manager approval" />
        </Field>
      </div>
    </FormDialog>
  );
}
