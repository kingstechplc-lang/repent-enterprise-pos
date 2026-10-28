'use client';
// Repent Enterprise — stocktakes: create count sheets (FULL/PARTIAL, blind or
// open), record counts offline-style with a save button, submit for review and
// approve variances (which adjust stock). Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, useList, FormDialog, Field, StatusBadge,
  formatDate, Badge2, SearchInput, PaginationBar, EmptyState, formatQty, ConfirmDialog, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { STOCKTAKE_STATUS } from '@/lib/types';
import { ClipboardList, Plus, Play, Save, Send, CheckCircle2, XCircle, EyeOff } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type StocktakeRow = {
  id: string; code: string; type: string; isBlind: boolean; status: string;
  locationName: string; createdByName: string | null; approvedByName: string | null;
  createdAt: string; approvedAt: string | null;
  lineCount: number; countedCount: number; varianceCount: number; totalVariance: number;
};

type StocktakeLine = {
  id: string; productId: string; productName: string; sku: string;
  expectedQty: number | null; countedQty: number | null; variance: number | null; note: string | null;
};

type StocktakeDetail = {
  id: string; code: string; type: string; isBlind: boolean; status: string;
  createdAt: string; approvedAt: string | null;
  location: { id: string; code: string; name: string };
  createdById: string | null; createdByName: string | null;
  approvedById: string | null; approvedByName: string | null;
  hideExpected: boolean;
  lines: StocktakeLine[];
  totals: { lines: number; counted: number; varianceLines: number; totalVariance: number };
};

type LocationOpt = { id: string; code: string; name: string; branchName: string | null; warehouseName: string | null };
type ProductOpt = { id: string; name: string; sku: string };

// =====================================================================
// Module
// =====================================================================

export default function StocktakesModule() {
  const { user } = useApp();
  const canCount = can(user, 'inventory.count');
  const [statusFilter, setStatusFilter] = useState('all');
  const list = useList<StocktakeRow>('/api/stocktakes', { status: statusFilter === 'all' ? undefined : statusFilter });

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setSelectedId(null), []);

  const columns: Column<StocktakeRow>[] = [
    { key: 'code', header: 'Count #', render: (r) => <span className="font-medium">{r.code}</span> },
    { key: 'location', header: 'Location', render: (r) => (
      <div className="min-w-0">
        <p className="truncate font-medium">{r.locationName}</p>
        <p className="text-xs text-muted-foreground">{r.type === 'FULL' ? 'Full count' : 'Partial count'}{r.isBlind ? ' · blind' : ''}</p>
      </div>
    ) },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'progress', header: 'Counted', className: 'text-right', render: (r) => (
      <span className="tabular-nums">{r.countedCount}/{r.lineCount}</span>
    ) },
    { key: 'variance', header: 'Variances', className: 'text-right hidden sm:table-cell', render: (r) => {
      if (r.status !== 'APPROVED') return <span className="text-muted-foreground">{r.status === 'REVIEW' || r.status === 'CANCELLED' ? `${r.varianceCount} line(s)` : '—'}</span>;
      const tone = r.totalVariance < 0 ? 'text-rose-700 font-medium' : r.totalVariance > 0 ? 'text-emerald-700 font-medium' : '';
      return <span className={`tabular-nums ${tone}`}>{r.totalVariance > 0 ? '+' : ''}{formatQty(r.totalVariance)}</span>;
    } },
    { key: 'created', header: 'Created', className: 'hidden md:table-cell', render: (r) => (
      <div className="text-muted-foreground">
        <p>{formatDate(r.createdAt, false)}</p>
        <p className="text-xs">{r.createdByName ?? '—'}</p>
      </div>
    ) },
    { key: 'approved', header: 'Approved by', className: 'hidden lg:table-cell', render: (r) => (
      <span className="text-muted-foreground">{r.approvedByName ?? '—'}</span>
    ) },
  ];

  return (
    <div>
      <PageHeader
        title="Stocktaking"
        description="Count stock at a location, review variances and approve adjustments that fix the books."
      />
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by count number…" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[190px] bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {STOCKTAKE_STATUS.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ').toLowerCase()}</SelectItem>)}
          </SelectContent>
        </Select>
        {canCount && (
          <Button onClick={() => setCreateOpen(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> New count
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(r) => setSelectedId(r.id)}
        empty={<EmptyState
          title="No stocktakes found"
          description={list.q || statusFilter !== 'all' ? 'Try clearing the search or status filter.' : 'Start a count sheet to verify stock on hand.'}
          action={canCount && !(list.q || statusFilter !== 'all') && (
            <Button variant="outline" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New count</Button>
          )}
        />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      <CreateStocktakeDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={() => list.refresh()} />
      <StocktakeDetailDialog stocktakeId={selectedId} onClose={closeDetail} onChanged={() => list.refresh()} />
    </div>
  );
}

// =====================================================================
// Create stocktake dialog
// =====================================================================

function CreateStocktakeDialog({ open, onOpenChange, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void;
}) {
  const { toast } = useToast();
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [locationId, setLocationId] = useState('');
  const [type, setType] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [isBlind, setIsBlind] = useState(false);
  const [productQ, setProductQ] = useState('');
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (open) {
      apiGet<{ items: LocationOpt[] }>('/api/warehouses/locations')
        .then((d) => setLocations(d.items ?? []))
        .catch(() => setLocations([]));
    } else {
      setLocationId(''); setType('FULL'); setIsBlind(false); setProductQ(''); setSelectedProducts(new Set()); setProducts([]);
    }
  }, [open]);

  useEffect(() => {
    if (!open || type !== 'PARTIAL') return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const d = await apiGet<{ items: ProductOpt[] }>(`/api/products${qs({ pageSize: 100, active: 'true', q: productQ })}`);
        setProducts(d.items ?? []);
      } catch {
        setProducts([]);
      }
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [open, type, productQ]);

  const toggleProduct = (id: string, checked: boolean) => {
    setSelectedProducts((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id); else next.delete(id);
      return next;
    });
  };

  const submit = async () => {
    if (!locationId) {
      toast({ title: 'Location required', description: 'Choose the location being counted.', variant: 'destructive' });
      return;
    }
    if (type === 'PARTIAL' && selectedProducts.size === 0) {
      toast({ title: 'Products required', description: 'A partial count needs at least one selected product.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const data = await apiPost<{ code: string; lineCount: number }>('/api/stocktakes', {
        locationId,
        type,
        isBlind,
        productIds: type === 'PARTIAL' ? [...selectedProducts] : null,
      });
      toast({
        title: `Count sheet ${data.code} created`,
        description: data.lineCount > 0
          ? `${data.lineCount} line(s) pre-filled from current balances. Start the count when ready.`
          : 'The sheet is empty — open it to add products before counting.',
      });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: 'Could not create stocktake', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New stock count"
      description="Expected quantities are captured from current stock the moment the sheet is created."
      footer={
        <div className="flex gap-2 justify-end w-full">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving ? 'Creating…' : 'Create count sheet'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Field label="Location" required>
          <Select value={locationId} onValueChange={setLocationId}>
            <SelectTrigger className="bg-background"><SelectValue placeholder="Choose the location to count" /></SelectTrigger>
            <SelectContent>
              {locations.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.code} · {l.name}{l.warehouseName ? ` (${l.warehouseName})` : l.branchName ? ` (${l.branchName})` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Count type">
            <Select value={type} onValueChange={(v) => setType(v as 'FULL' | 'PARTIAL')}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="FULL">Full count (all stocked products)</SelectItem>
                <SelectItem value="PARTIAL">Partial count (selected products)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <div className="flex items-center justify-between rounded-md border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5"><EyeOff className="h-4 w-4 text-muted-foreground" /> Blind count</p>
              <p className="text-xs text-muted-foreground">Hides expected quantities from the counter.</p>
            </div>
            <Switch checked={isBlind} onCheckedChange={setIsBlind} aria-label="Blind count" />
          </div>
        </div>

        {type === 'PARTIAL' && (
          <div className="border rounded-lg p-3 space-y-2 bg-muted/20">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">Products to count</h4>
              <span className="text-xs text-muted-foreground">{selectedProducts.size} selected</span>
            </div>
            <SearchInput value={productQ} onChange={setProductQ} placeholder="Search products…" />
            <div className="max-h-56 overflow-y-auto rounded-md border bg-card" style={{ scrollbarWidth: 'thin' }}>
              {products.length === 0 ? (
                <p className="text-sm text-muted-foreground p-3 text-center">No products match the search.</p>
              ) : products.map((p) => (
                <label key={p.id} className="flex items-center gap-3 px-3 py-2 border-b last:border-0 hover:bg-muted/40 cursor-pointer">
                  <Checkbox
                    checked={selectedProducts.has(p.id)}
                    onCheckedChange={(c) => toggleProduct(p.id, c === true)}
                    aria-label={`Include ${p.name} in the count`}
                  />
                  <span className="text-sm truncate">{p.name}</span>
                  <span className="text-xs text-muted-foreground ml-auto">{p.sku}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Stocktake detail — count sheet / review / approve
// =====================================================================

function StocktakeDetailDialog({ stocktakeId, onClose, onChanged }: {
  stocktakeId: string | null; onClose: () => void; onChanged: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const [detail, setDetail] = useState<StocktakeDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Local count edits (offline-ish: kept in state until "Save counts").
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [zeroMissingOpen, setZeroMissingOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [approveOpen, setApproveOpen] = useState(false);

  const load = useCallback(async (id: string, silent = false) => {
    if (!silent) { setLoading(true); setDetail(null); }
    try {
      const d = await apiGet<StocktakeDetail>(`/api/stocktakes/${id}`);
      setDetail(d);
      // Seed local edit state from the server.
      const seed: Record<string, string> = {};
      for (const l of d.lines) seed[l.id] = l.countedQty === null ? '' : String(l.countedQty);
      setCounts(seed);
      setDirty(false);
    } catch (err) {
      toast({ title: 'Could not load stocktake', description: errorMessage(err), variant: 'destructive' });
      onClose();
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast, onClose]);

  useEffect(() => { if (stocktakeId) void load(stocktakeId); }, [stocktakeId, load]);

  // Lines whose local (unsaved) count differs from the server.
  const unsavedCount = useMemo(() => {
    if (!detail) return 0;
    return detail.lines.filter((l) => {
      const local = counts[l.id];
      if (local === undefined || local === '') return l.countedQty === null ? 0 : 1; // cleared an existing count
      return parseInt(local, 10) !== l.countedQty;
    }).length;
  }, [detail, counts]);

  const runAction = async (action: string, body?: Record<string, unknown>, successDescription?: string) => {
    if (!detail) return false;
    setBusyAction(action);
    try {
      const res = await apiPatch<{ result: { code: string; status: string } }>(`/api/stocktakes/${detail.id}`, { action, ...body });
      toast({ title: `${res.result.code} — ${res.result.status.replaceAll('_', ' ').toLowerCase()}`, description: successDescription });
      await load(detail.id, true);
      onChanged();
      return true;
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  if (!stocktakeId) return null;

  const isCreator = detail?.createdById === user?.id;
  const canCount = can(user, 'inventory.count');
  const canApprove = can(user, 'inventory.count.approve');

  const counting = detail?.status === 'IN_PROGRESS';
  const canStart = detail?.status === 'DRAFT' && (isCreator || canCount);
  const canSave = counting && canCount;
  const canSubmit = counting && (isCreator || canCount);
  const showApprove = detail?.status === 'REVIEW' && canApprove && (!isCreator || !!user?.isSuperAdmin);
  const showCancel = !!detail && ['DRAFT', 'IN_PROGRESS'].includes(detail.status) && (isCreator || canCount || canApprove);

  // Variance preview in review mode.
  const varianceTone = (v: number | null) => v === null || v === 0 ? '' : v > 0 ? 'text-emerald-700 font-medium' : 'text-rose-700 font-medium';

  const saveCounts = async () => {
    if (!detail) return;
    const payload: { lineId: string; countedQty: number }[] = [];
    for (const l of detail.lines) {
      const raw = counts[l.id];
      if (raw === undefined || raw === '') continue;
      const n = parseInt(raw, 10);
      if (Number.isNaN(n) || n < 0) {
        toast({ title: 'Invalid count', description: `${l.productName}: counted quantity must be zero or more.`, variant: 'destructive' });
        return;
      }
      if (n !== l.countedQty) payload.push({ lineId: l.id, countedQty: n });
    }
    if (payload.length === 0) {
      toast({ title: 'Nothing to save', description: 'Enter or change at least one counted quantity first.' });
      return;
    }
    const ok = await runAction('save_counts', { counts: payload }, `${payload.length} line(s) saved.`);
    if (ok) setDirty(false);
  };

  const submitReview = async (zeroMissing: boolean) => {
    if (zeroMissing) {
      setZeroMissingOpen(false);
    }
    // Include any unsaved local counts before submitting.
    const payload: { lineId: string; countedQty: number }[] = [];
    if (detail) {
      for (const l of detail.lines) {
        const raw = counts[l.id];
        if (raw !== undefined && raw !== '') {
          const n = parseInt(raw, 10);
          if (!Number.isNaN(n) && n >= 0 && n !== l.countedQty) payload.push({ lineId: l.id, countedQty: n });
        }
      }
    }
    if (payload.length > 0) {
      const saved = await runAction('save_counts', { counts: payload });
      if (!saved) return;
    }
    await runAction('submit_review', { zeroMissing }, 'The sheet is now in review — variances are visible to the approver.');
  };

  const missingCount = detail
    ? detail.lines.filter((l) => (counts[l.id] === undefined || counts[l.id] === '') && l.countedQty === null).length
    : 0;

  return (
    <>
      <FormDialog
        open={!!stocktakeId}
        onOpenChange={(o) => { if (!o && !busyAction && !dirty) onClose(); }}
        size="full"
        icon={<ClipboardList className="h-5 w-5" />}
        title={detail ? `Stocktake ${detail.code}` : 'Loading…'}
        description={detail
          ? `${detail.location.name} · ${detail.type === 'FULL' ? 'full count' : 'partial count'}${detail.isBlind ? ' · blind' : ''} · created by ${detail.createdByName ?? '—'} ${formatDate(detail.createdAt)}`
          : undefined}
        footer={detail && (
          <div className="flex flex-wrap gap-2 justify-end w-full">
            {showApprove && (
              <Button onClick={() => setApproveOpen(true)} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <CheckCircle2 className="h-4 w-4 mr-1" /> {busyAction === 'approve' ? 'Approving…' : 'Approve & adjust stock'}
              </Button>
            )}
            {canSave && (
              <Button onClick={saveCounts} disabled={!!busyAction || unsavedCount === 0} variant="outline">
                <Save className="h-4 w-4 mr-1" /> {busyAction === 'save_counts' ? 'Saving…' : `Save counts${unsavedCount > 0 ? ` (${unsavedCount})` : ''}`}
              </Button>
            )}
            {canSubmit && (
              <Button onClick={() => missingCount > 0 ? setZeroMissingOpen(true) : void submitReview(false)} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <Send className="h-4 w-4 mr-1" /> Submit for review
              </Button>
            )}
            {canStart && (
              <Button onClick={() => runAction('start', undefined, 'Counting can now begin.')} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <Play className="h-4 w-4 mr-1" /> Start count
              </Button>
            )}
            {showCancel && (
              <Button variant="ghost" onClick={() => setCancelOpen(true)} disabled={!!busyAction} className="text-rose-700 hover:bg-rose-50">
                <XCircle className="h-4 w-4 mr-1" /> Cancel count
              </Button>
            )}
          </div>
        )}
      >
        {loading || !detail ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Loading stocktake…</p>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center flex-wrap gap-2 text-sm">
              <StatusBadge status={detail.status} />
              {detail.isBlind && detail.status !== 'DRAFT' && detail.status !== 'IN_PROGRESS' && <Badge2 tone="slate">blind — expected now visible</Badge2>}
              {detail.isBlind && (detail.status === 'DRAFT' || detail.status === 'IN_PROGRESS') && <Badge2 tone="amber">blind — expected hidden until review</Badge2>}
              <span className="text-muted-foreground">
                {detail.totals.counted}/{detail.totals.lines} lines counted
                {detail.status === 'APPROVED' && ` · ${detail.totals.varianceLines} variance line(s), net ${detail.totals.totalVariance > 0 ? '+' : ''}${formatQty(detail.totals.totalVariance)}`}
              </span>
              {dirty && <Badge2 tone="amber">unsaved counts</Badge2>}
            </div>

            <div className="border rounded-lg overflow-auto max-h-[55vh]" style={{ scrollbarWidth: 'thin' }}>
              <table className="w-full text-sm">
                <thead className="bg-muted/60 sticky top-0 z-10">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Product</th>
                    <th className="text-right font-medium px-2 py-2">{detail.hideExpected ? 'Expected (hidden)' : 'Expected'}</th>
                    <th className="text-right font-medium px-2 py-2 w-28">Counted</th>
                    <th className="text-right font-medium px-3 py-2">Variance</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.length === 0 && (
                    <tr><td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                      This sheet is empty. Cancel it and create a partial count with selected products.
                    </td></tr>
                  )}
                  {detail.lines.map((l) => {
                    const local = counts[l.id] ?? '';
                    const countedNow = local !== '' ? parseInt(local, 10) : l.countedQty;
                    const liveVariance = detail.hideExpected || countedNow === null ? null : countedNow - l.expectedQty!;
                    return (
                      <tr key={l.id} className="border-t">
                        <td className="px-3 py-2">
                          <p className="font-medium">{l.productName}</p>
                          <p className="text-xs text-muted-foreground">{l.sku}</p>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">
                          {detail.hideExpected ? '· · ·' : formatQty(l.expectedQty)}
                        </td>
                        <td className="px-2 py-2 text-right">
                          {counting ? (
                            <Input
                              type="number" min={0} inputMode="numeric"
                              className="w-24 text-right bg-background ml-auto"
                              value={local}
                              placeholder="—"
                              onChange={(e) => { setCounts((c) => ({ ...c, [l.id]: e.target.value })); setDirty(true); }}
                              aria-label={`Counted quantity for ${l.productName}`}
                            />
                          ) : (
                            <span className="tabular-nums">{l.countedQty ?? '—'}</span>
                          )}
                        </td>
                        <td className={`px-3 py-2 text-right tabular-nums ${counting ? varianceTone(liveVariance) : varianceTone(l.variance)}`}>
                          {counting
                            ? (liveVariance === null ? '—' : (liveVariance > 0 ? '+' : '') + formatQty(liveVariance))
                            : (detail.hideExpected ? '—' : (l.variance === null ? '—' : (l.variance > 0 ? '+' : '') + formatQty(l.variance)))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {counting && missingCount > 0 && (
              <p className="text-xs text-amber-700 flex items-center gap-1.5">
                <ClipboardList className="h-3.5 w-3.5" /> {missingCount} line(s) not counted yet — they must be counted (or zeroed) before review.
              </p>
            )}
            {detail.status === 'APPROVED' && detail.approvedByName && (
              <p className="text-xs text-muted-foreground">Approved by {detail.approvedByName} on {formatDate(detail.approvedAt)} — stock adjusted via STOCKTAKE movements.</p>
            )}
          </div>
        )}
      </FormDialog>

      {/* zero missing counts */}
      <ConfirmDialog
        open={zeroMissingOpen}
        onOpenChange={setZeroMissingOpen}
        title="Set uncounted lines to zero?"
        description={`${missingCount} line(s) have no count recorded. They will be saved as ZERO (expected stock missing). This is usually intentional for shrinkage counts.`}
        confirmLabel="Zero them & submit"
        onConfirm={async () => { await submitReview(true); }}
      />

      {/* approve variances */}
      <ConfirmDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title={`Approve ${detail?.code ?? ''}?`}
        description={`Every non-zero variance is applied to stock at ${detail?.location.name ?? 'the location'} via STOCKTAKE movements — this corrects the books to the counted quantities.`}
        confirmLabel="Approve & adjust"
        onConfirm={async () => { await runAction('approve', undefined, 'Variances applied — stock adjusted.'); }}
      />

      {/* cancel */}
      <FormDialog
        open={cancelOpen}
        onOpenChange={(o) => { if (!o && !busyAction) setCancelOpen(false); }}
        title={`Cancel ${detail?.code ?? ''}`}
        description="Only draft or in-progress counts can be cancelled."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={!!busyAction}>Cancel</Button>
            <Button
              variant="destructive" disabled={!!busyAction}
              onClick={async () => {
                if (cancelReason.trim().length < 3) {
                  toast({ title: 'Reason required', description: 'Explain why this count is cancelled.', variant: 'destructive' });
                  return;
                }
                const ok = await runAction('cancel', { reason: cancelReason.trim() });
                if (ok) { setCancelOpen(false); setCancelReason(''); }
              }}
            >
              Cancel count
            </Button>
          </div>
        }
      >
        <Field label="Reason" required>
          <Input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Why is this count cancelled?" />
        </Field>
      </FormDialog>
    </>
  );
}
