'use client';
// Repent Enterprise — Inventory & Stock module: live stock balances (per
// location or grouped by product with valuation), adjustments, write-offs and
// the full movement ledger. Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost, qs, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, Badge2, SearchInput, FormDialog, Field, StatCard, PaginationBar,
  formatDate, formatQty, useList, EmptyState, type Column,
} from '../app/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { STOCK_MOVEMENT_TYPES } from '@/lib/types';
import { Boxes, ArrowDownUp, RefreshCw, AlertTriangle, PackageX } from 'lucide-react';

type ProductInfo = {
  id: string; name: string; sku: string; unit: string; reorderLevel: number;
  retailPrice: number; costPrice: number; trackBatches?: boolean; isActive?: boolean;
};
type LocationInfo = { id: string; code: string; name: string; branchName: string | null; warehouseName: string | null };
type LocationOpt = { id: string; code: string; name: string; branchId: string | null; branchName: string | null; warehouseName: string | null };
type BalanceRow = {
  id: string; product: ProductInfo; location: LocationInfo;
  quantity: number; reserved: number; available: number; orgOnHand: number;
};
type GroupedRow = { id: string; product: ProductInfo; totalOnHand: number; totalValue: number };
type LevelsData = {
  items: (BalanceRow & Partial<GroupedRow>)[];
  total: number;
  locations: LocationOpt[];
  valuation?: { productCount: number; totalOnHand: number; totalValue: number } | null;
};
type MovementRow = {
  id: string; createdAt: string; type: string; quantity: number; balanceAfter: number;
  reason: string | null; refType: string | null; refId: string | null;
  product: { name: string; sku: string }; location: { name: string; code: string; branchName: string | null };
  user: string | null;
};
type BranchOpt = { id: string; code: string; name: string };

export default function InventoryModule() {
  const { user } = useApp();
  const canAdjust = can(user, 'inventory.adjust');
  const [tab, setTab] = useState('levels');

  return (
    <div>
      <PageHeader
        title="Inventory & Stock"
        description="Live stock balances across branches and warehouses, with the complete movement ledger. All changes are reason-tracked and audited."
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="levels"><Boxes className="h-4 w-4" /> Stock Levels</TabsTrigger>
          <TabsTrigger value="movements"><ArrowDownUp className="h-4 w-4" /> Movements</TabsTrigger>
        </TabsList>
        <TabsContent value="levels" className="mt-4">
          <StockLevels canAdjust={canAdjust} />
        </TabsContent>
        <TabsContent value="movements" className="mt-4">
          <MovementsLedger />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ============================== STOCK LEVELS ==============================

function StockLevels({ canAdjust }: { canAdjust: boolean }) {
  const { toast } = useToast();
  const { user } = useApp();
  const orgWide = !user?.branchId;

  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [branchId, setBranchId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<LevelsData>({ items: [], total: 0, locations: [] });
  const [loading, setLoading] = useState(true);
  const [branchOpts, setBranchOpts] = useState<BranchOpt[]>([]);

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => { setDebouncedQ(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  // Branch options for org-wide users (branch-restricted users are scoped server-side)
  useEffect(() => {
    if (!orgWide) return;
    let cancel = false;
    apiGet<{ items: BranchOpt[] }>('/api/branches')
      .then((d) => { if (!cancel) setBranchOpts(d.items ?? []); })
      .catch(() => {});
    return () => { cancel = true; };
  }, [orgWide]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<LevelsData>(`/api/inventory${qs({
        q: debouncedQ || undefined,
        branchId: branchId || undefined,
        locationId: locationId || undefined,
        lowStock: lowOnly || undefined,
        groupBy: grouped ? 'product' : undefined,
        page,
        pageSize,
      })}`);
      setData(res);
    } catch (err) {
      toast({ title: 'Could not load stock levels', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, branchId, locationId, lowOnly, grouped, page, pageSize, toast]);

  useEffect(() => { load(); }, [load]);

  const changeBranch = (v: string) => { setBranchId(v === 'all' ? '' : v); setLocationId(''); setPage(1); };
  const changeLocation = (v: string) => { setLocationId(v === 'all' ? '' : v); setPage(1); };

  // ---- Adjust dialog ----
  const [adjustRow, setAdjustRow] = useState<BalanceRow | null>(null);
  const [adjMode, setAdjMode] = useState<'DELTA' | 'SET'>('DELTA');
  const [adjValue, setAdjValue] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [busy, setBusy] = useState(false);

  const openAdjust = (row: BalanceRow) => {
    setAdjustRow(row);
    setAdjMode('DELTA');
    setAdjValue('');
    setAdjReason('');
  };

  const submitAdjust = async () => {
    if (!adjustRow) return;
    const value = Number(adjValue);
    if (adjValue === '' || !Number.isInteger(value)) {
      toast({ title: 'Enter a whole number', description: 'The value must be an integer quantity.', variant: 'destructive' });
      return;
    }
    if (adjMode === 'SET' && value < 0) {
      toast({ title: 'Invalid value', description: 'SET mode cannot target a negative quantity.', variant: 'destructive' });
      return;
    }
    if (adjMode === 'DELTA' && value === 0) {
      toast({ title: 'Invalid value', description: 'A DELTA adjustment cannot be zero.', variant: 'destructive' });
      return;
    }
    if (adjReason.trim().length < 5) {
      toast({ title: 'Reason required', description: 'Provide a reason of at least 5 characters for the audit trail.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ adjusted: boolean; delta: number; balanceAfter: number; code: string | null }>(
        '/api/inventory/adjust',
        { productId: adjustRow.product.id, locationId: adjustRow.location.id, mode: adjMode, value, reason: adjReason.trim() },
      );
      if (res.adjusted) {
        toast({
          title: `Stock adjusted (${res.delta > 0 ? '+' : ''}${res.delta})`,
          description: `${adjustRow.product.name} @ ${adjustRow.location.name} — new balance ${res.balanceAfter}${res.code ? ` · ${res.code}` : ''}`,
        });
      } else {
        toast({ title: 'No change needed', description: 'The stock already matches the requested value.' });
      }
      setAdjustRow(null);
      await load();
    } catch (err) {
      toast({ title: 'Adjustment failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  // ---- Write-off dialog ----
  const [writeRow, setWriteRow] = useState<BalanceRow | null>(null);
  const [woQty, setWoQty] = useState('');
  const [woReason, setWoReason] = useState('');
  const [woDamaged, setWoDamaged] = useState(false);

  const openWriteOff = (row: BalanceRow) => {
    setWriteRow(row);
    setWoQty('1');
    setWoReason('');
    setWoDamaged(false);
  };

  const submitWriteOff = async () => {
    if (!writeRow) return;
    const qty = Number(woQty);
    if (woQty === '' || !Number.isInteger(qty) || qty <= 0) {
      toast({ title: 'Invalid quantity', description: 'Enter a whole number greater than zero.', variant: 'destructive' });
      return;
    }
    if (woReason.trim().length < 5) {
      toast({ title: 'Reason required', description: 'Provide a reason of at least 5 characters for the audit trail.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ code: string; quantity: number; cost: number; balanceAfter: number; journalPosted: boolean }>(
        '/api/inventory/write-off',
        { productId: writeRow.product.id, locationId: writeRow.location.id, quantity: qty, reason: woReason.trim(), damaged: woDamaged },
      );
      toast({
        title: `${woDamaged ? 'Damage' : 'Write-off'} recorded — ${res.code}`,
        description: `${res.quantity} × ${writeRow.product.name} @ ${writeRow.location.name} · cost ${(res.cost / 100).toFixed(2)} · new balance ${res.balanceAfter}${res.journalPosted ? ' · journal posted' : ''}`,
      });
      setWriteRow(null);
      await load();
    } catch (err) {
      toast({ title: 'Write-off failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  // ---- Columns ----
  const columns: Column<BalanceRow & Partial<GroupedRow>>[] = useMemo(() => {
    const cols: Column<BalanceRow & Partial<GroupedRow>>[] = grouped
      ? [
          {
            key: 'product', header: 'Product',
            render: (r) => (
              <div>
                <p className="font-medium">{r.product.name}</p>
                <p className="text-xs text-muted-foreground">{r.product.sku} · per {r.product.unit}</p>
              </div>
            ),
          },
          {
            key: 'onhand', header: 'Total on hand', className: 'text-right',
            render: (r) => <span className="font-medium tabular-nums">{formatQty(r.totalOnHand ?? 0)}</span>,
          },
          {
            key: 'value', header: 'Stock value (cost)', className: 'text-right',
            render: (r) => <span className="tabular-nums"><Money minor={r.totalValue ?? 0} /></span>,
          },
          {
            key: 'reorder', header: 'Reorder at', className: 'text-right hidden md:table-cell',
            render: (r) => <span className="tabular-nums text-muted-foreground">{r.product.reorderLevel > 0 ? formatQty(r.product.reorderLevel) : '—'}</span>,
          },
          {
            key: 'status', header: 'Status',
            render: (r) => {
              const onHand = r.totalOnHand ?? 0;
              if (onHand <= 0) return <Badge2 tone="rose">out of stock</Badge2>;
              if (r.product.reorderLevel > 0 && onHand <= r.product.reorderLevel) return <Badge2 tone="amber">low stock</Badge2>;
              return <Badge2 tone="green">in stock</Badge2>;
            },
          },
        ]
      : [
          {
            key: 'product', header: 'Product',
            render: (r) => (
              <div>
                <p className="font-medium">{r.product.name}</p>
                <p className="text-xs text-muted-foreground">{r.product.sku} · per {r.product.unit}</p>
              </div>
            ),
          },
          {
            key: 'location', header: 'Location',
            render: (r) => r.location ? (
              <div>
                <p>{r.location.name}</p>
                <p className="text-xs text-muted-foreground">{r.location.branchName ?? r.location.warehouseName ?? r.location.code}</p>
              </div>
            ) : '—',
          },
          {
            key: 'qty', header: 'On hand', className: 'text-right',
            render: (r) => (
              <span className={`font-medium tabular-nums ${r.quantity <= 0 ? 'text-rose-600' : ''}`}>{formatQty(r.quantity ?? 0)}</span>
            ),
          },
          {
            key: 'reserved', header: 'Reserved', className: 'text-right hidden lg:table-cell',
            render: (r) => (r.reserved ? <span className="tabular-nums">{formatQty(r.reserved)}</span> : <span className="text-muted-foreground">—</span>),
          },
          {
            key: 'available', header: 'Available', className: 'text-right hidden md:table-cell',
            render: (r) => <span className="tabular-nums">{formatQty(r.available ?? 0)}</span>,
          },
          {
            key: 'status', header: 'Status',
            render: (r) => {
              const onHand = r.orgOnHand ?? 0;
              if (onHand <= 0) return <Badge2 tone="rose">out of stock</Badge2>;
              if ((r.product?.reorderLevel ?? 0) > 0 && onHand <= r.product.reorderLevel) return <Badge2 tone="amber">low stock</Badge2>;
              return <Badge2 tone="green">in stock</Badge2>;
            },
          },
        ];
    if (canAdjust && !grouped) {
      cols.push({
        key: 'actions', header: 'Actions', className: 'text-right',
        render: (r) => (
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="outline" onClick={() => openAdjust(r as BalanceRow)}>Adjust</Button>
            <Button size="sm" variant="outline" className="text-rose-600 hover:text-rose-700 border-rose-200 hover:bg-rose-50" onClick={() => openWriteOff(r as BalanceRow)}>
              <PackageX className="h-3.5 w-3.5 mr-1" /> Write off
            </Button>
          </div>
        ),
      });
    }
    return cols;
  }, [grouped, canAdjust]);

  const totalPages = Math.max(1, Math.ceil(data.total / pageSize));

  return (
    <div>
      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-4">
        <SearchInput value={q} onChange={setQ} placeholder="Search product or SKU…" />
        {orgWide && branchOpts.length > 1 && (
          <Select value={branchId || 'all'} onValueChange={changeBranch}>
            <SelectTrigger className="bg-background" aria-label="Filter by branch"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branchOpts.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {!grouped && (
          <Select value={locationId || 'all'} onValueChange={changeLocation}>
            <SelectTrigger className="bg-background" aria-label="Filter by location"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All locations</SelectItem>
              {data.locations.map((l) => (
                <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="flex items-center gap-4 rounded-lg border bg-card px-3 py-2">
          <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
            <Switch checked={lowOnly} onCheckedChange={(v) => { setLowOnly(v); setPage(1); }} aria-label="Show only low stock" />
            <span className="flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Low stock only</span>
          </label>
          <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
            <Switch checked={grouped} onCheckedChange={(v) => { setGrouped(v); setPage(1); }} aria-label="Group by product" />
            By product
          </label>
        </div>
      </div>

      {/* Valuation summary (grouped view) */}
      {grouped && data.valuation && (
        <div className="stagger grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <StatCard title="Products in view" value={formatQty(data.valuation.productCount)} icon={<Boxes className="h-5 w-5" />} tone="navy" />
          <StatCard title="Units on hand" value={formatQty(data.valuation.totalOnHand)} sub="within the current filters" tone="teal" />
          <StatCard title="Stock value at cost" value={<Money minor={data.valuation.totalValue} />} sub="total on hand × product cost" tone="gold" />
        </div>
      )}

      <DataTable
        columns={columns}
        rows={data.items as (BalanceRow & Partial<GroupedRow>)[]} disablePagination
        loading={loading}
        empty={
          <EmptyState
            title={lowOnly ? 'No low-stock products' : 'No stock records'}
            description={lowOnly ? 'Nothing is at or below its reorder level with the current filters.' : 'Stock balances will appear here once products are stocked at a location.'}
          />
        }
      />
      <PaginationBar page={page} totalPages={totalPages} onPage={setPage} total={data.total} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />

      {/* Adjust dialog */}
      <FormDialog
        open={!!adjustRow}
        onOpenChange={(o) => { if (!busy && !o) setAdjustRow(null); }}
        title="Adjust stock"
        description={adjustRow ? `${adjustRow.product.name} — ${adjustRow.location.name} (current on hand: ${formatQty(adjustRow.quantity)})` : ''}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mode">
              <Select value={adjMode} onValueChange={(v) => setAdjMode(v as 'DELTA' | 'SET')}>
                <SelectTrigger className="bg-background" aria-label="Adjustment mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DELTA">Delta — add / remove</SelectItem>
                  <SelectItem value="SET">Set — counted quantity</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={adjMode === 'SET' ? 'New quantity' : 'Delta (+ / −)'} required>
              <Input
                inputMode="numeric" type="number" step="1"
                value={adjValue} onChange={(e) => setAdjValue(e.target.value)}
                placeholder={adjMode === 'SET' ? 'e.g. 25' : 'e.g. -3 or 5'}
              />
            </Field>
          </div>
          <Field label="Reason" required hint="Minimum 5 characters — recorded in the audit trail.">
            <Textarea rows={3} value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Cycle count found two extra units on the shelf" />
          </Field>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setAdjustRow(null)} disabled={busy}>Cancel</Button>
          <Button onClick={submitAdjust} disabled={busy} className="bg-emerald-600 hover:bg-emerald-700">
            {busy ? 'Applying…' : 'Apply adjustment'}
          </Button>
        </div>
      </FormDialog>

      {/* Write-off dialog */}
      <FormDialog
        open={!!writeRow}
        onOpenChange={(o) => { if (!busy && !o) setWriteRow(null); }}
        title="Write off stock"
        description={writeRow ? `${writeRow.product.name} — ${writeRow.location.name} (on hand: ${formatQty(writeRow.quantity)})` : ''}
      >
        <div className="space-y-4">
          <Field label="Quantity" required hint={writeRow ? `Available: ${formatQty(writeRow.quantity)}` : undefined}>
            <Input inputMode="numeric" type="number" min="1" step="1" value={woQty} onChange={(e) => setWoQty(e.target.value)} />
          </Field>
          <Field label="Reason" required hint="Minimum 5 characters — recorded in the audit trail.">
            <Textarea rows={3} value={woReason} onChange={(e) => setWoReason(e.target.value)} placeholder="e.g. Stock expired on the shelf — removing from saleable inventory" />
          </Field>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Damaged goods</p>
              <p className="text-xs text-muted-foreground">Records the movement as DAMAGE instead of WRITE_OFF.</p>
            </div>
            <Switch checked={woDamaged} onCheckedChange={setWoDamaged} aria-label="Mark as damaged goods" />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setWriteRow(null)} disabled={busy}>Cancel</Button>
          <Button onClick={submitWriteOff} disabled={busy} className="bg-rose-600 hover:bg-rose-700 text-white">
            {busy ? 'Recording…' : 'Record write-off'}
          </Button>
        </div>
      </FormDialog>
    </div>
  );
}

// ============================== MOVEMENTS LEDGER ==============================

function MovementsLedger() {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const list = useList<MovementRow>('/api/inventory/movements', {
    type: type || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  useEffect(() => {
    if (list.error) {
      toast({ title: 'Could not load movements', description: list.error, variant: 'destructive' });
    }
  }, [list.error]);

  // Debounced product search
  useEffect(() => {
    const t = setTimeout(() => { list.setQ(search.trim()); list.setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const columns: Column<MovementRow>[] = [
    { key: 'date', header: 'Date', render: (r) => <span className="text-muted-foreground whitespace-nowrap">{formatDate(r.createdAt)}</span> },
    {
      key: 'product', header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium">{r.product.name}</p>
          <p className="text-xs text-muted-foreground">{r.product.sku}</p>
        </div>
      ),
    },
    {
      key: 'type', header: 'Type',
      render: (r) => {
        const tone = ['SALE', 'TRANSFER_OUT', 'WRITE_OFF', 'DAMAGE', 'RETURN_OUT'].includes(r.type)
          ? 'rose'
          : ['PURCHASE', 'RETURN_IN', 'OPENING', 'REPLENISH', 'TRANSFER_IN'].includes(r.type)
            ? 'green'
            : 'slate';
        return <Badge2 tone={tone as 'rose' | 'green' | 'slate'}>{r.type.replaceAll('_', ' ').toLowerCase()}</Badge2>;
      },
    },
    {
      key: 'qty', header: 'Qty', className: 'text-right',
      render: (r) => (
        <span className={`font-medium tabular-nums ${r.quantity < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
          {r.quantity > 0 ? `+${formatQty(r.quantity)}` : formatQty(r.quantity)}
        </span>
      ),
    },
    { key: 'balance', header: 'Balance', className: 'text-right hidden sm:table-cell', render: (r) => <span className="tabular-nums">{formatQty(r.balanceAfter)}</span> },
    {
      key: 'location', header: 'Location', className: 'hidden md:table-cell',
      render: (r) => (
        <div>
          <p>{r.location.name}</p>
          <p className="text-xs text-muted-foreground">{r.location.branchName ?? r.location.code}</p>
        </div>
      ),
    },
    {
      key: 'ref', header: 'Reference', className: 'hidden lg:table-cell',
      render: (r) => r.refType ? (
        <span className="text-xs text-muted-foreground" title={r.refId ?? undefined}>
          {r.refType}{r.refId && !r.refId.startsWith('cmv') ? ` · ${r.refId}` : ''}
        </span>
      ) : <span className="text-muted-foreground">—</span>,
    },
    { key: 'user', header: 'User', className: 'hidden xl:table-cell', render: (r) => r.user ?? '—' },
    {
      key: 'reason', header: 'Reason', className: 'hidden xl:table-cell max-w-[220px]',
      render: (r) => r.reason ? <span className="text-xs text-muted-foreground truncate block" title={r.reason}>{r.reason}</span> : <span className="text-muted-foreground">—</span>,
    },
  ];

  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search product or SKU…" />
        <Select value={type || 'all'} onValueChange={(v) => { setType(v === 'all' ? '' : v); list.setPage(1); }}>
          <SelectTrigger className="bg-background" aria-label="Filter by movement type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {STOCK_MOVEMENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{t.replaceAll('_', ' ').toLowerCase()}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); list.setPage(1); }} aria-label="From date" className="bg-background" />
        <div className="flex gap-2">
          <Input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); list.setPage(1); }} aria-label="To date" className="bg-background" />
          <Button variant="outline" size="icon" aria-label="Refresh movements" onClick={() => list.refresh()}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <DataTable columns={columns} rows={list.items} disablePagination loading={list.loading} />
      <PaginationBar {...list.pagination} />
    </div>
  );
}
