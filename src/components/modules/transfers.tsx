'use client';
// Repent Enterprise — stock transfers: list, lifecycle detail with per-line
// quantities, and creation with live source-stock display.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, useList, FormDialog, Field, StatusBadge,
  formatDate, Badge2, SearchInput, PaginationBar, EmptyState, formatQty, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { TRANSFER_STATUS } from '@/lib/types';
import { ArrowLeftRight, Plus, Trash2, Send, CheckCircle2, XCircle, Truck, PackageCheck, AlertTriangle, RefreshCw } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type TransferRow = {
  id: string; code: string; status: string;
  fromLocationName: string; toLocationName: string;
  expectedDate: string | null; createdAt: string; updatedAt: string;
  createdById: string | null; createdByName: string | null;
  lineCount: number; totalQtyRequested: number; totalQtyApproved: number; totalQtyDispatched: number; totalQtyReceived: number;
};

type TransferLine = {
  id: string; productId: string; productName: string; sku: string; trackBatches: boolean;
  batchId: string | null; batchNumber: string | null; batchExpiryDate: string | null;
  qtyRequested: number; qtyApproved: number | null; qtyDispatched: number | null; qtyReceived: number | null;
};

type TransferDetail = {
  id: string; code: string; status: string; notes: string | null; expectedDate: string | null;
  createdAt: string; updatedAt: string;
  fromLocation: { id: string; code: string; name: string; branch: { name: string } | null; warehouse: { name: string } | null };
  toLocation: { id: string; code: string; name: string; branch: { name: string } | null; warehouse: { name: string } | null };
  createdById: string | null; createdByName: string | null;
  approvedById: string | null; approvedByName: string | null;
  dispatchedById: string | null; dispatchedByName: string | null;
  receivedById: string | null; receivedByName: string | null;
  lines: TransferLine[];
  totals: { requested: number; approved: number; dispatched: number; received: number };
};

type LocationOpt = {
  id: string; code: string; name: string; type: string;
  branchName: string | null; warehouseName: string | null;
};

type ProductOpt = { id: string; name: string; sku: string; trackBatches: boolean };

function locationLabel(l: { code: string; name: string; branchName?: string | null; warehouseName?: string | null; branch?: { name: string } | null; warehouse?: { name: string } | null }) {
  const owner = l.warehouseName ?? l.warehouse?.name ?? l.branchName ?? l.branch?.name ?? null;
  return owner ? `${l.name} · ${owner}` : l.name;
}

// =====================================================================
// Module
// =====================================================================

export default function TransfersModule() {
  const { user } = useApp();
  const canCreate = can(user, 'inventory.transfer.create');
  const [statusFilter, setStatusFilter] = useState('all');
  const list = useList<TransferRow>('/api/transfers', { status: statusFilter === 'all' ? undefined : statusFilter });

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setSelectedId(null), []);

  const columns: Column<TransferRow>[] = [
    { key: 'code', header: 'Transfer #', render: (r) => <span className="font-medium">{r.code}</span> },
    { key: 'from', header: 'From', render: (r) => <span className="truncate block max-w-[150px]">{r.fromLocationName}</span> },
    { key: 'to', header: 'To', className: 'hidden sm:table-cell', render: (r) => <span className="truncate block max-w-[150px]">{r.toLocationName}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'qty', header: 'Qty', className: 'text-right', render: (r) => (
      <span className="tabular-nums">
        {r.status === 'DRAFT' || r.status === 'SUBMITTED' ? formatQty(r.totalQtyRequested)
          : r.status === 'APPROVED' ? formatQty(r.totalQtyApproved)
          : `${formatQty(r.totalQtyReceived)}/${formatQty(r.totalQtyDispatched)}`}
      </span>
    ) },
    { key: 'created', header: 'Created', className: 'hidden md:table-cell', render: (r) => (
      <div className="text-muted-foreground">
        <p>{formatDate(r.createdAt, false)}</p>
        <p className="text-xs">{r.createdByName ?? '—'}</p>
      </div>
    ) },
  ];

  return (
    <div>
      <PageHeader
        title="Stock Transfers"
        description="Move stock between warehouses, branches and locations with full approval and tracking."
      />
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by transfer number…" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[190px] bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {TRANSFER_STATUS.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ').toLowerCase()}</SelectItem>)}
          </SelectContent>
        </Select>
        {canCreate && (
          <Button onClick={() => setCreateOpen(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> New transfer
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(r) => setSelectedId(r.id)}
        empty={<EmptyState
          title="No transfers found"
          description={list.q || statusFilter !== 'all' ? 'Try clearing the search or status filter.' : 'Create a transfer to move stock between locations.'}
          action={canCreate && !(list.q || statusFilter !== 'all') && (
            <Button variant="outline" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New transfer</Button>
          )}
        />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      <CreateTransferDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={() => list.refresh()} />
      <TransferDetailDialog transferId={selectedId} onClose={closeDetail} onChanged={() => list.refresh()} />
    </div>
  );
}

// =====================================================================
// Create transfer dialog (with live source stock)
// =====================================================================

type DraftLine = { key: number; productId: string; productName: string; sku: string; qty: number; stock: number | null; stockLoading: boolean };

function CreateTransferDialog({ open, onOpenChange, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void;
}) {
  const { toast } = useToast();
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [fromLocationId, setFromLocationId] = useState('');
  const [toLocationId, setToLocationId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ key: 1, productId: '', productName: '', sku: '', qty: 1, stock: null, stockLoading: false }]);
  const keyRef = useRef(2);
  const [saving, setSaving] = useState(false);
  const linesRef = useRef<DraftLine[]>([]);
  linesRef.current = lines;

  // Product search (debounced, server-side).
  const [productQ, setProductQ] = useState('');
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);

  useEffect(() => {
    if (open) {
      apiGet<{ items: LocationOpt[] }>('/api/warehouses/locations')
        .then((d) => setLocations(d.items ?? []))
        .catch(() => setLocations([]));
    } else {
      setFromLocationId(''); setToLocationId(''); setExpectedDate(''); setNotes('');
      setLines([{ key: 1, productId: '', productName: '', sku: '', qty: 1, stock: null, stockLoading: false }]);
      keyRef.current = 2;
    }
  }, [open]);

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

  // Live stock at the source: query per product (sku is unique) at that location.
  const loadStock = useCallback(async (line: DraftLine): Promise<number | null> => {
    if (!line.productId || !fromLocationId) return null;
    try {
      const d = await apiGet<{ items: { product: { id: string }; quantity: number; available: number }[] }>(
        `/api/inventory${qs({ locationId: fromLocationId, q: line.sku, pageSize: 50 })}`
      );
      const row = d.items?.find((it) => it.product.id === line.productId);
      return row ? row.available : 0;
    } catch {
      return null;
    }
  }, [fromLocationId]);

  const refreshLineStock = useCallback(async (key: number) => {
    const line = linesRef.current.find((l) => l.key === key);
    if (!line || !line.productId || !fromLocationId) return;
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, stockLoading: true } : l)));
    const stock = await loadStock(line);
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, stock, stockLoading: false } : l)));
  }, [loadStock, fromLocationId]);

  // Re-check stock for all lines whenever the source location changes.
  useEffect(() => {
    if (!open || !fromLocationId) return;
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
  }, [open, fromLocationId, loadStock]);

  const updateLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const onPickProduct = (key: number, productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, productId, productName: p.name, sku: p.sku, stock: null, stockLoading: true } : l)));
    void (async () => {
      const stock = await loadStock({ key, productId, productName: p.name, sku: p.sku, qty: 1, stock: null, stockLoading: false });
      setLines((ls) => ls.map((l) => (l.key === key ? { ...l, stock, stockLoading: false } : l)));
    })();
  };

  const addLine = () => {
    setLines((ls) => [...ls, { key: keyRef.current++, productId: '', productName: '', sku: '', qty: 1, stock: null, stockLoading: false }]);
  };
  const removeLine = (key: number) => setLines((ls) => ls.filter((l) => l.key !== key));

  const submit = async () => {
    if (!fromLocationId || !toLocationId) {
      toast({ title: 'Locations required', description: 'Choose both a source and a destination location.', variant: 'destructive' });
      return;
    }
    if (fromLocationId === toLocationId) {
      toast({ title: 'Locations must differ', description: 'Stock cannot be transferred to the same location.', variant: 'destructive' });
      return;
    }
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (valid.length === 0) {
      toast({ title: 'No valid lines', description: 'Add at least one product with a quantity.', variant: 'destructive' });
      return;
    }
    const short = valid.find((l) => l.stock !== null && l.qty > l.stock);
    if (short) {
      toast({
        title: 'Insufficient stock',
        description: `${short.productName}: only ${short.stock} available at the source location.`,
        variant: 'destructive',
      });
      return;
    }
    setSaving(true);
    try {
      const data = await apiPost<{ code: string; totalQty: number }>('/api/transfers', {
        fromLocationId,
        toLocationId,
        expectedDate: expectedDate || null,
        notes: notes.trim() || null,
        lines: valid.map((l) => ({ productId: l.productId, qtyRequested: l.qty })),
      });
      toast({ title: `Transfer ${data.code} created`, description: `${data.totalQty} unit(s) queued as DRAFT. Submit it for approval when ready.` });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: 'Could not create transfer', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const fromLocation = locations.find((l) => l.id === fromLocationId);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="2xl"
      title="New stock transfer"
      description="Move stock from one location to another. The source must hold the stock; it will be re-checked at dispatch."
      footer={
        <div className="flex items-center gap-2 justify-end w-full">
          <span className="mr-auto text-sm text-muted-foreground">
            {validLineCount(lines)} line(s) · {lines.filter((l) => l.productId && l.qty > 0).reduce((s, l) => s + l.qty, 0)} unit(s)
          </span>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving ? 'Creating…' : 'Create draft transfer'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="From location" required hint="Stock is deducted from here on dispatch.">
            <Select value={fromLocationId} onValueChange={setFromLocationId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Choose source" /></SelectTrigger>
              <SelectContent>
                {locations.filter((l) => l.id !== toLocationId).map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.code} · {locationLabel(l)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="To location" required hint="Stock arrives here on receipt.">
            <Select value={toLocationId} onValueChange={setToLocationId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Choose destination" /></SelectTrigger>
              <SelectContent>
                {locations.filter((l) => l.id !== fromLocationId).map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.code} · {locationLabel(l)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Expected date">
            <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          </Field>
          <Field label="Notes">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes for the approver" />
          </Field>
        </div>

        <div className="border rounded-lg p-3 space-y-2 bg-muted/20">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Transfer lines</h4>
            <div className="flex items-center gap-2 flex-1 max-w-[240px]">
              <SearchInput value={productQ} onChange={setProductQ} placeholder="Find products…" />
            </div>
          </div>
          {lines.map((l) => {
            const over = l.stock !== null && l.qty > l.stock;
            return (
              <div key={l.key} className="grid grid-cols-12 gap-2 items-start p-2 rounded-md border bg-card">
                <div className="col-span-12 sm:col-span-6">
                  <Field label="Product">
                    <Select value={l.productId} onValueChange={(v) => onPickProduct(l.key, v)}>
                      <SelectTrigger className="bg-background"><SelectValue placeholder={productsLoading ? 'Loading…' : 'Select product'} /></SelectTrigger>
                      <SelectContent>
                        {products.map((opt) => (
                          <SelectItem key={opt.id} value={opt.id}>
                            {opt.name} <span className="text-muted-foreground">({opt.sku}){opt.trackBatches ? ' · batch' : ''}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <Field label="Qty">
                    <Input type="number" min={1} value={l.qty} onChange={(e) => updateLine(l.key, { qty: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
                  </Field>
                </div>
                <div className="col-span-6 sm:col-span-3 flex items-end pb-1">
                  {l.productId && (
                    <p className={`text-xs ${over ? 'text-rose-600 font-medium' : 'text-muted-foreground'}`}>
                      {l.stockLoading ? 'Checking stock…'
                        : l.stock === null ? 'Stock unknown'
                        : over
                          ? <span className="flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" /> {l.stock} at source — insufficient</span>
                          : `On hand at ${fromLocation?.name ?? 'source'}: ${formatQty(l.stock)}`}
                    </p>
                  )}
                </div>
                <div className="col-span-2 sm:col-span-1 flex items-end justify-end pb-0.5">
                  <Button type="button" variant="ghost" size="icon" className="text-rose-600 hover:bg-rose-50" onClick={() => removeLine(l.key)} disabled={lines.length === 1} aria-label="Remove line">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={addLine}><Plus className="h-4 w-4 mr-1" /> Add line</Button>
            {fromLocationId && (
              <Button
                type="button" variant="ghost" size="sm"
                onClick={() => lines.forEach((l) => { if (l.productId) void refreshLineStock(l.key); })}
              >
                <RefreshCw className="h-4 w-4 mr-1" /> Refresh stock
              </Button>
            )}
          </div>
        </div>
      </div>
    </FormDialog>
  );
}

function validLineCount(lines: DraftLine[]): number {
  return lines.filter((l) => l.productId && l.qty > 0).length;
}

// =====================================================================
// Transfer detail dialog with lifecycle actions
// =====================================================================

const FLOW_STEPS = ['DRAFT', 'SUBMITTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED'];

function TransferDetailDialog({ transferId, onClose, onChanged }: {
  transferId: string | null; onClose: () => void; onChanged: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const [detail, setDetail] = useState<TransferDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [approveOpen, setApproveOpen] = useState(false);
  const [approveQtys, setApproveQtys] = useState<Record<string, number>>({});
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, number>>({});
  const [exceptionOpen, setExceptionOpen] = useState(false);
  const [exceptionNote, setExceptionNote] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const load = useCallback(async (id: string, silent = false) => {
    if (!silent) { setLoading(true); setDetail(null); }
    try {
      const d = await apiGet<TransferDetail>(`/api/transfers/${id}`);
      setDetail(d);
    } catch (err) {
      toast({ title: 'Could not load transfer', description: errorMessage(err), variant: 'destructive' });
      onClose();
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast, onClose]);

  useEffect(() => { if (transferId) void load(transferId); }, [transferId, load]);

  const runAction = async (action: string, body?: Record<string, unknown>) => {
    if (!detail) return;
    setBusyAction(action);
    try {
      const res = await apiPatch<{ result: { code: string; status: string } }>(`/api/transfers/${detail.id}`, { action, ...body });
      toast({
        title: `${res.result.code} — ${res.result.status.replaceAll('_', ' ').toLowerCase()}`,
        description: action === 'dispatch' ? 'Stock has left the source location.'
          : action === 'receive' ? 'Stock applied to the destination location.'
          : action === 'complete_exception' ? 'Transfer completed; the discrepancy is recorded on the notes.'
          : undefined,
      });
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

  if (!transferId) return null;

  const isCreator = detail?.createdById === user?.id;
  const canCreate = can(user, 'inventory.transfer.create');
  const canApprove = can(user, 'inventory.transfer.approve');
  const canDispatch = can(user, 'inventory.transfer.dispatch');
  const canReceive = can(user, 'inventory.transfer.receive');

  const showSubmit = detail?.status === 'DRAFT' && (isCreator || canCreate);
  const showApprove = detail?.status === 'SUBMITTED' && canApprove && (!isCreator || !!user?.isSuperAdmin);
  const showReject = detail?.status === 'SUBMITTED' && canApprove;
  const showDispatch = detail?.status === 'APPROVED' && canDispatch;
  const showReceive = detail?.status === 'IN_TRANSIT' && canReceive;
  const showException = detail?.status === 'IN_TRANSIT' && canReceive
    && !!detail && detail.lines.some((l) => (l.qtyDispatched ?? 0) > (l.qtyReceived ?? 0));
  const showCancel = !!detail && ['DRAFT', 'SUBMITTED', 'APPROVED'].includes(detail.status) && (isCreator || canApprove || canCreate);

  const openApprove = () => {
    if (!detail) return;
    const qtys: Record<string, number> = {};
    for (const l of detail.lines) qtys[l.id] = l.qtyRequested;
    setApproveQtys(qtys);
    setApproveOpen(true);
  };

  const submitApprove = async () => {
    if (!detail) return;
    const bad = detail.lines.find((l) => (approveQtys[l.id] ?? 0) > l.qtyRequested || (approveQtys[l.id] ?? 0) < 0);
    if (bad) {
      toast({ title: 'Invalid approved quantity', description: `${bad.productName}: approved quantity must be between 0 and ${bad.qtyRequested}.`, variant: 'destructive' });
      return;
    }
    const ok = await runAction('approve', {
      approvals: detail.lines.map((l) => ({ lineId: l.id, qtyApproved: approveQtys[l.id] ?? l.qtyRequested })),
    });
    if (ok) setApproveOpen(false);
  };

  const openReceive = () => {
    if (!detail) return;
    const qtys: Record<string, number> = {};
    for (const l of detail.lines) qtys[l.id] = Math.max(0, (l.qtyDispatched ?? 0) - (l.qtyReceived ?? 0));
    setReceiveQtys(qtys);
    setReceiveOpen(true);
  };

  const submitReceive = async () => {
    if (!detail) return;
    const bad = detail.lines.find((l) => (receiveQtys[l.id] ?? 0) > ((l.qtyDispatched ?? 0) - (l.qtyReceived ?? 0)) || (receiveQtys[l.id] ?? 0) < 0);
    if (bad) {
      toast({
        title: 'Invalid received quantity',
        description: `${bad.productName}: receive between 0 and ${(bad.qtyDispatched ?? 0) - (bad.qtyReceived ?? 0)} (undelivered).`,
        variant: 'destructive',
      });
      return;
    }
    const anyPositive = detail.lines.some((l) => (receiveQtys[l.id] ?? 0) > 0);
    if (!anyPositive) {
      toast({ title: 'Nothing to receive', description: 'Enter at least one quantity greater than zero, or use "Complete with discrepancy".', variant: 'destructive' });
      return;
    }
    const ok = await runAction('receive', {
      receipts: detail.lines
        .map((l) => ({ lineId: l.id, qtyReceived: receiveQtys[l.id] ?? 0 }))
        .filter((r) => r.qtyReceived > 0),
    });
    if (ok) setReceiveOpen(false);
  };

  const submitReject = async () => {
    if (reason.trim().length < 3) {
      toast({ title: 'Reason required', description: 'Explain why this transfer is being rejected.', variant: 'destructive' });
      return;
    }
    const ok = await runAction('reject', { reason: reason.trim() });
    if (ok) { setRejectOpen(false); setReason(''); }
  };

  const submitException = async () => {
    if (exceptionNote.trim().length < 3) {
      toast({ title: 'Note required', description: 'Document what happened to the missing or damaged goods.', variant: 'destructive' });
      return;
    }
    const ok = await runAction('complete_exception', { note: exceptionNote.trim() });
    if (ok) { setExceptionOpen(false); setExceptionNote(''); }
  };

  const submitCancel = async () => {
    if (cancelReason.trim().length < 3) {
      toast({ title: 'Reason required', description: 'Explain why this transfer is being cancelled.', variant: 'destructive' });
      return;
    }
    const ok = await runAction('cancel', { reason: cancelReason.trim() });
    if (ok) { setCancelOpen(false); setCancelReason(''); }
  };

  const stepIndex = detail ? FLOW_STEPS.indexOf(detail.status) : -1;
  const isEndBad = detail?.status === 'REJECTED' || detail?.status === 'CANCELLED';

  return (
    <>
      <FormDialog
        open={!!transferId}
        onOpenChange={(o) => { if (!o && !busyAction) onClose(); }}
        size="full"
        icon={<Truck className="h-5 w-5" />}
        title={detail ? `Transfer ${detail.code}` : 'Loading…'}
        description={detail ? `${locationLabel(detail.fromLocation)} → ${locationLabel(detail.toLocation)}` : undefined}
        footer={detail && (
          <div className="flex flex-wrap gap-2 justify-end w-full">
            {showReceive && (
              <Button onClick={openReceive} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <PackageCheck className="h-4 w-4 mr-1" /> {busyAction === 'receive' ? 'Receiving…' : 'Receive stock'}
              </Button>
            )}
            {showException && (
              <Button variant="outline" onClick={() => setExceptionOpen(true)} disabled={!!busyAction}>
                <AlertTriangle className="h-4 w-4 mr-1" /> Complete with discrepancy
              </Button>
            )}
            {showDispatch && (
              <Button onClick={() => runAction('dispatch')} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <Truck className="h-4 w-4 mr-1" /> {busyAction === 'dispatch' ? 'Dispatching…' : 'Dispatch'}
              </Button>
            )}
            {showApprove && (
              <Button onClick={openApprove} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <CheckCircle2 className="h-4 w-4 mr-1" /> Approve
              </Button>
            )}
            {showReject && (
              <Button variant="outline" onClick={() => setRejectOpen(true)} disabled={!!busyAction} className="text-rose-700 border-rose-200 hover:bg-rose-50">
                <XCircle className="h-4 w-4 mr-1" /> Reject
              </Button>
            )}
            {showSubmit && (
              <Button variant="outline" onClick={() => runAction('submit')} disabled={!!busyAction}>
                <Send className="h-4 w-4 mr-1" /> {busyAction === 'submit' ? 'Submitting…' : 'Submit for approval'}
              </Button>
            )}
            {showCancel && (
              <Button variant="ghost" onClick={() => setCancelOpen(true)} disabled={!!busyAction} className="text-rose-700 hover:bg-rose-50">
                Cancel transfer
              </Button>
            )}
          </div>
        )}
      >
        {loading || !detail ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Loading transfer…</p>
        ) : (
          <div className="space-y-4">
            {/* status flow */}
            <div className="flex items-center flex-wrap gap-1.5 text-xs">
              {FLOW_STEPS.map((s, i) => (
                <React.Fragment key={s}>
                  {i > 0 && <ArrowLeftRight className="h-3 w-3 text-muted-foreground/50 mx-0.5" />}
                  <span className={`px-2 py-1 rounded-full font-medium ${
                    detail.status === s ? 'bg-emerald-100 text-emerald-800'
                      : stepIndex >= 0 && i < stepIndex ? 'bg-muted text-muted-foreground'
                      : 'bg-muted text-muted-foreground'
                  }`}>{s.replaceAll('_', ' ').toLowerCase()}</span>
                </React.Fragment>
              ))}
              {detail.status === 'COMPLETED' && <Badge2 tone="slate">completed with discrepancy</Badge2>}
              {isEndBad && <Badge2 tone="rose">{detail.status.toLowerCase()}</Badge2>}
            </div>

            {/* meta */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div><p className="text-xs text-muted-foreground uppercase tracking-wide">Created</p><p>{formatDate(detail.createdAt)}</p><p className="text-xs text-muted-foreground">{detail.createdByName ?? '—'}</p></div>
              <div><p className="text-xs text-muted-foreground uppercase tracking-wide">Approved</p><p>{detail.approvedByName ?? '—'}</p></div>
              <div><p className="text-xs text-muted-foreground uppercase tracking-wide">Dispatched</p><p>{detail.dispatchedByName ?? '—'}</p></div>
              <div><p className="text-xs text-muted-foreground uppercase tracking-wide">Received</p><p>{detail.receivedByName ?? '—'}</p></div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div><p className="text-xs text-muted-foreground uppercase tracking-wide">Expected</p><p>{detail.expectedDate ? formatDate(detail.expectedDate, false) : '—'}</p></div>
              <div><p className="text-xs text-muted-foreground uppercase tracking-wide">Progress</p>
                <p className="tabular-nums">{formatQty(detail.totals.received)} received of {formatQty(detail.totals.dispatched)} dispatched ({formatQty(detail.totals.requested)} requested)</p>
              </div>
            </div>
            {detail.notes && (
              <div className="rounded-md bg-muted/40 border p-3 text-sm whitespace-pre-line">{detail.notes}</div>
            )}

            {/* lines */}
            <div className="border rounded-lg overflow-auto" style={{ scrollbarWidth: 'thin' }}>
              <table className="w-full text-sm">
                <thead className="bg-muted/60">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Product</th>
                    <th className="text-right font-medium px-2 py-2">Requested</th>
                    <th className="text-right font-medium px-2 py-2">Approved</th>
                    <th className="text-right font-medium px-2 py-2">Dispatched</th>
                    <th className="text-right font-medium px-3 py-2">Received</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((l) => (
                    <tr key={l.id} className="border-t">
                      <td className="px-3 py-2.5">
                        <p className="font-medium">{l.productName}</p>
                        <p className="text-xs text-muted-foreground">
                          {l.sku}{l.batchNumber ? ` · batch ${l.batchNumber}` : ''}{l.trackBatches && !l.batchNumber ? ' · batch-tracked' : ''}
                        </p>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{formatQty(l.qtyRequested)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{l.qtyApproved ?? '—'}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{l.qtyDispatched ?? '—'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className={(l.qtyReceived ?? 0) >= (l.qtyDispatched ?? 0) && (l.qtyDispatched ?? 0) > 0 ? 'text-emerald-700 font-medium' : ''}>
                          {l.qtyReceived ?? '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </FormDialog>

      {/* approve with per-line quantities */}
      <FormDialog
        open={approveOpen}
        onOpenChange={(o) => { if (!o && !busyAction) setApproveOpen(false); }}
        title={`Approve ${detail?.code ?? ''}`}
        description="Approved quantities default to the full request. You may reduce any line (never below zero, never above the request)."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setApproveOpen(false)} disabled={!!busyAction}>Cancel</Button>
            <Button onClick={submitApprove} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {busyAction === 'approve' ? 'Approving…' : 'Approve transfer'}
            </Button>
          </div>
        }
      >
        {detail && (
          <div className="space-y-2">
            {detail.lines.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-3 border rounded-md px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{l.productName}</p>
                  <p className="text-xs text-muted-foreground">{l.sku} · requested {l.qtyRequested}</p>
                </div>
                <Input
                  type="number" min={0} max={l.qtyRequested} className="w-24 text-right bg-background"
                  value={approveQtys[l.id] ?? l.qtyRequested}
                  onChange={(e) => setApproveQtys((q) => ({ ...q, [l.id]: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                  aria-label={`Approved quantity for ${l.productName}`}
                />
              </div>
            ))}
          </div>
        )}
      </FormDialog>

      {/* receive with per-line quantities */}
      <FormDialog
        open={receiveOpen}
        onOpenChange={(o) => { if (!o && !busyAction) setReceiveOpen(false); }}
        title={`Receive ${detail?.code ?? ''}`}
        description="Enter what physically arrived. Partial receipts keep the transfer in transit; batch numbers are carried over from dispatch."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setReceiveOpen(false)} disabled={!!busyAction}>Cancel</Button>
            <Button onClick={submitReceive} disabled={!!busyAction} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {busyAction === 'receive' ? 'Receiving…' : 'Receive stock'}
            </Button>
          </div>
        }
      >
        {detail && (
          <div className="space-y-2">
            {detail.lines.map((l) => {
              const remaining = Math.max(0, (l.qtyDispatched ?? 0) - (l.qtyReceived ?? 0));
              return (
                <div key={l.id} className="flex items-center justify-between gap-3 border rounded-md px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{l.productName}</p>
                    <p className="text-xs text-muted-foreground">
                      {l.sku}{l.batchNumber ? ` · batch ${l.batchNumber}` : ''} · dispatched {l.qtyDispatched ?? 0}, received {l.qtyReceived ?? 0}
                    </p>
                  </div>
                  <Input
                    type="number" min={0} max={remaining} className="w-24 text-right bg-background"
                    value={receiveQtys[l.id] ?? remaining}
                    disabled={remaining <= 0}
                    onChange={(e) => setReceiveQtys((q) => ({ ...q, [l.id]: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                    aria-label={`Received quantity for ${l.productName}`}
                  />
                </div>
              );
            })}
            {detail.lines.every((l) => (l.qtyDispatched ?? 0) - (l.qtyReceived ?? 0) <= 0) && (
              <p className="text-sm text-muted-foreground">Everything has already been received.</p>
            )}
          </div>
        )}
      </FormDialog>

      {/* reject */}
      <FormDialog
        open={rejectOpen}
        onOpenChange={(o) => { if (!o && !busyAction) setRejectOpen(false); }}
        title={`Reject ${detail?.code ?? ''}`}
        description="The transfer will be returned to the requester with your reason."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={!!busyAction}>Cancel</Button>
            <Button onClick={submitReject} disabled={!!busyAction} variant="destructive">Reject transfer</Button>
          </div>
        }
      >
        <Field label="Reason" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this transfer rejected?" rows={3} />
        </Field>
      </FormDialog>

      {/* complete with discrepancy */}
      <FormDialog
        open={exceptionOpen}
        onOpenChange={(o) => { if (!o && !busyAction) setExceptionOpen(false); }}
        title={`Complete ${detail?.code ?? ''} with discrepancy`}
        description="Closes the transfer. Missing or damaged quantities are documented on the notes — no phantom stock is created."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setExceptionOpen(false)} disabled={!!busyAction}>Cancel</Button>
            <Button onClick={submitException} disabled={!!busyAction} className="bg-amber-600 hover:bg-amber-700 text-white">Complete</Button>
          </div>
        }
      >
        <Field label="Discrepancy note" required hint="e.g. 2 bags damaged in transit — returned to sender.">
          <Textarea value={exceptionNote} onChange={(e) => setExceptionNote(e.target.value)} rows={3} />
        </Field>
      </FormDialog>

      {/* cancel */}
      <FormDialog
        open={cancelOpen}
        onOpenChange={(o) => { if (!o && !busyAction) setCancelOpen(false); }}
        title={`Cancel ${detail?.code ?? ''}`}
        description="Only draft, submitted or approved transfers can be cancelled."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={!!busyAction}>Cancel</Button>
            <Button onClick={submitCancel} disabled={!!busyAction} variant="destructive">Cancel transfer</Button>
          </div>
        }
      >
        <Field label="Reason" required>
          <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Why is this transfer cancelled?" rows={3} />
        </Field>
      </FormDialog>
    </>
  );
}
