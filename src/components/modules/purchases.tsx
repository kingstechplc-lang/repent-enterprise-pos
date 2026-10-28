'use client';
// Repent Enterprise — purchasing & goods receiving: PO lifecycle + receipts register.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  ConfirmDialog, formatDate, Badge2, SearchInput, PaginationBar, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { PO_STATUS } from '@/lib/types';
import { Plus, Truck, PackageCheck, Trash2, ClipboardCheck, AlertTriangle } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type POListRow = {
  id: string; code: string; status: string; total: number; expectedDate: string | null;
  createdAt: string; updatedAt: string;
  supplierId: string; supplierName: string;
  destinationLocationName: string | null;
  createdByName: string | null; createdById: string | null;
  lineCount: number; receiptCount: number; qtyOrdered: number; qtyReceived: number;
};

type POLine = {
  id: string; productId: string; productName: string; sku: string; unit: string;
  trackBatches: boolean; qtyOrdered: number; qtyReceived: number; unitCost: number;
  lineTotal: number; note: string | null;
};

type PODetail = {
  id: string; code: string; status: string; total: number; expectedDate: string | null;
  notes: string | null; createdAt: string; updatedAt: string;
  supplier: { id: string; name: string; phone: string | null; contactPerson: string | null };
  destinationLocation: { id: string; name: string; code: string } | null;
  createdById: string | null; createdByName: string | null;
  approvedById: string | null; approvedByName: string | null;
  lines: POLine[];
  goodsReceipts: {
    id: string; code: string; receivedAt: string; total: number; notes: string | null;
    locationName: string; receivedByName: string | null; lineCount: number;
  }[];
};

type GRLine = {
  id: string; productName: string; sku: string; qtyReceived: number; qtyRejected: number;
  rejectReason: string | null; batchNumber: string | null; expiryDate: string | null;
  unitCost: number; lineTotal: number;
};

type GRRow = {
  id: string; code: string; receivedAt: string; total: number; notes: string | null;
  status: string; supplierName: string; locationName: string;
  receivedByName: string | null; purchaseOrderId: string | null; purchaseOrderCode: string | null;
  lineCount: number; lines: GRLine[];
};

type SupplierOpt = { id: string; name: string; isActive: boolean };
type LocationOpt = { id: string; name: string; code: string; branchName: string | null; warehouseName: string | null };
type ProductOpt = { id: string; name: string; sku: string; costPrice: number; trackBatches: boolean; unit: string };

// ---------- shared option loaders ----------

function useOptions<T>(path: string | null) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const d = await apiGet<{ items: T[] }>(path);
      setItems(d.items ?? []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { void load(); }, [load]);
  return { items, loading };
}

/** Products with server-side search (debounced), used by the PO line editor. */
function useProductSearch(enabled: boolean) {
  const [q, setQ] = useState('');
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const d = await apiGet<{ items: ProductOpt[] }>(`/api/products${qs({ pageSize: 200, active: 'true', q })}`);
      setProducts(d.items ?? []);
    } catch {
      setProducts([]);
    } finally {
      setLoading(false);
    }
  }, [q, enabled]);

  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 300);
    return () => { clearTimeout(t); };
  }, [load]);

  return { q, setQ, products, loading };
}

// =====================================================================
// Module
// =====================================================================

export default function PurchasesModule() {
  return (
    <div>
      <PageHeader
        title="Purchases & Receiving"
        description="Raise purchase orders, get them approved and receive goods into stock."
      />
      <Tabs defaultValue="orders">
        <TabsList className="mb-3">
          <TabsTrigger value="orders"><Truck className="h-4 w-4 mr-1.5" />Purchase Orders</TabsTrigger>
          <TabsTrigger value="receipts"><PackageCheck className="h-4 w-4 mr-1.5" />Goods Receipts</TabsTrigger>
        </TabsList>
        <TabsContent value="orders"><PurchaseOrdersTab /></TabsContent>
        <TabsContent value="receipts"><GoodsReceiptsTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// =====================================================================
// Tab 1: purchase orders
// =====================================================================

function PurchaseOrdersTab() {
  const { user } = useApp();
  const canCreate = can(user, 'purchases.create');
  const [statusFilter, setStatusFilter] = useState('all');
  const list = useList<POListRow>('/api/purchases', { status: statusFilter === 'all' ? undefined : statusFilter });

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const closeDetail = useCallback(() => setSelectedId(null), []);

  const columns: Column<POListRow>[] = [
    { key: 'code', header: 'PO #', render: (r) => <span className="font-medium">{r.code}</span> },
    { key: 'supplier', header: 'Supplier', render: (r) => <span className="truncate block max-w-[180px]">{r.supplierName}</span> },
    { key: 'destination', header: 'Destination', className: 'hidden lg:table-cell', render: (r) => <span className="text-muted-foreground">{r.destinationLocationName ?? '—'}</span> },
    { key: 'expected', header: 'Expected', className: 'hidden md:table-cell', render: (r) => <span className="text-muted-foreground">{r.expectedDate ? formatDate(r.expectedDate, false) : '—'}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'progress',
      header: 'Received',
      className: 'text-right',
      render: (r) => (
        <span className={`tabular-nums ${r.qtyReceived >= r.qtyOrdered && r.qtyOrdered > 0 ? 'text-emerald-700 font-medium' : ''}`}>
          {r.qtyReceived}/{r.qtyOrdered}
        </span>
      ),
    },
    { key: 'total', header: 'Total', className: 'text-right', render: (r) => <Money minor={r.total} /> },
  ];

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by PO number or supplier…" />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[190px] bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {PO_STATUS.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ').toLowerCase()}</SelectItem>)}
          </SelectContent>
        </Select>
        {canCreate && (
          <Button onClick={() => setCreateOpen(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> New PO
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(r) => setSelectedId(r.id)}
        empty={<EmptyState
          title="No purchase orders found"
          description={list.q || statusFilter !== 'all' ? 'Try clearing the search or status filter.' : 'Raise your first purchase order to restock your shelves.'}
          action={canCreate && !(list.q || statusFilter !== 'all') && (
            <Button onClick={() => setCreateOpen(true)} variant="outline"><Plus className="h-4 w-4 mr-1" /> New PO</Button>
          )}
        />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      <CreatePODialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => list.refresh()}
      />
      <PODetailDialog
        poId={selectedId}
        onClose={closeDetail}
        onChanged={() => list.refresh()}
      />
    </div>
  );
}

// ---------- create PO dialog ----------

type DraftLine = { key: number; productId: string; qty: number; unitCost: number };

function CreatePODialog({ open, onOpenChange, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void;
}) {
  const { toast } = useToast();
  const suppliers = useOptions<SupplierOpt>(open ? '/api/suppliers?pageSize=200&active=true' : null);
  const locations = useOptions<LocationOpt>(open ? '/api/purchases/locations' : null);
  const products = useProductSearch(open);

  const [supplierId, setSupplierId] = useState('');
  const [locationId, setLocationId] = useState('none');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ key: 1, productId: '', qty: 1, unitCost: 0 }]);
  const keyRef = useRef(2);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setSupplierId(''); setLocationId('none'); setExpectedDate(''); setNotes('');
      setLines([{ key: 1, productId: '', qty: 1, unitCost: 0 }]);
      keyRef.current = 2;
    }
  }, [open]);

  const productMap = useMemo(() => new Map(products.products.map((p) => [p.id, p])), [products.products]);
  const total = lines.reduce((s, l) => s + (l.qty > 0 ? l.qty * l.unitCost : 0), 0);

  const addLine = () => {
    setLines((ls) => [...ls, { key: keyRef.current++, productId: '', qty: 1, unitCost: 0 }]);
  };
  const removeLine = (key: number) => setLines((ls) => ls.filter((l) => l.key !== key));
  const updateLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const onPickProduct = (key: number, productId: string) => {
    const p = productMap.get(productId);
    updateLine(key, { productId, unitCost: p ? p.costPrice : 0 });
  };

  const submit = async () => {
    if (!supplierId) {
      toast({ title: 'Supplier required', description: 'Choose a supplier for this order.', variant: 'destructive' });
      return;
    }
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (valid.length === 0) {
      toast({ title: 'No valid lines', description: 'Add at least one product with a quantity.', variant: 'destructive' });
      return;
    }
    if (lines.some((l) => l.productId && l.qty <= 0)) {
      toast({ title: 'Invalid quantity', description: 'Every line needs a quantity of at least 1.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const data = await apiPost<{ code: string; total: number }>('/api/purchases', {
        supplierId,
        destinationLocationId: locationId !== 'none' ? locationId : null,
        expectedDate: expectedDate || null,
        notes: notes.trim() || null,
        lines: valid.map((l) => ({ productId: l.productId, qtyOrdered: l.qty, unitCost: l.unitCost })),
      });
      toast({ title: `Purchase order ${data.code} created`, description: `Draft saved — total GH₵ ${(data.total / 100).toFixed(2)}. Submit it for approval when ready.` });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: 'Could not create purchase order', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="2xl"
      title="New purchase order"
      description="Draft an order to a supplier. It starts as DRAFT and needs approval before receiving."
      footer={
        <div className="flex items-center gap-2 justify-end w-full">
          <span className="mr-auto text-sm text-muted-foreground">Order total: <span className="font-semibold text-foreground"><Money minor={total} /></span></span>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving ? 'Creating…' : 'Create draft PO'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supplier" required>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder={suppliers.loading ? 'Loading…' : 'Choose supplier'} /></SelectTrigger>
              <SelectContent>
                {suppliers.items.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Destination location" hint="Where goods will be received.">
            <Select value={locationId} onValueChange={setLocationId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Optional" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not specified</SelectItem>
                {locations.items.map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.name}{l.warehouseName ? ` · ${l.warehouseName}` : l.branchName ? ` · ${l.branchName}` : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Expected delivery date">
            <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          </Field>
          <Field label="Notes">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes for the approver" />
          </Field>
        </div>

        <div className="border rounded-lg p-3 space-y-2 bg-muted/20">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Order lines</h4>
            <div className="flex-1 max-w-[220px]">
              <SearchInput value={products.q} onChange={products.setQ} placeholder="Find products…" />
            </div>
          </div>
          {lines.map((l) => {
            const p = productMap.get(l.productId);
            return (
              <div key={l.key} className="grid grid-cols-12 gap-2 items-start p-2 rounded-md border bg-card">
                <div className="col-span-12 sm:col-span-5">
                  <Field label="Product">
                    <Select value={l.productId} onValueChange={(v) => onPickProduct(l.key, v)}>
                      <SelectTrigger className="bg-background"><SelectValue placeholder={products.loading ? 'Loading…' : 'Select product'} /></SelectTrigger>
                      <SelectContent>
                        {products.products.map((opt) => (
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
                <div className="col-span-5 sm:col-span-3">
                  <Field label="Unit cost">
                    <MoneyInput value={l.unitCost} onChange={(v) => updateLine(l.key, { unitCost: v })} />
                  </Field>
                </div>
                <div className="col-span-3 sm:col-span-2 flex items-end gap-2 pb-0.5">
                  <div className="flex-1 text-right text-sm tabular-nums text-muted-foreground min-w-0">
                    {l.qty > 0 ? <Money minor={l.qty * l.unitCost} /> : '—'}
                  </div>
                  <Button type="button" variant="ghost" size="icon" className="text-rose-600 hover:bg-rose-50" onClick={() => removeLine(l.key)} disabled={lines.length === 1} aria-label="Remove line">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {p?.trackBatches && (
                  <p className="col-span-12 text-xs text-amber-700 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" /> {p.name} is batch/expiry-tracked — batch numbers will be required at receiving.
                  </p>
                )}
              </div>
            );
          })}
          <Button type="button" variant="outline" size="sm" onClick={addLine}><Plus className="h-4 w-4 mr-1" /> Add line</Button>
        </div>
      </div>
    </FormDialog>
  );
}

// ---------- PO detail dialog ----------

function PODetailDialog({ poId, onClose, onChanged }: {
  poId: string | null; onClose: () => void; onChanged: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const [detail, setDetail] = useState<PODetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | { action: 'submit' | 'approve' | 'cancel'; label: string; description: string }>(null);

  const load = useCallback(async (id: string, silent = false) => {
    if (!silent) { setLoading(true); setDetail(null); }
    try {
      setDetail(await apiGet<PODetail>(`/api/purchases/${id}`));
    } catch (err) {
      toast({ title: 'Could not load purchase order', description: errorMessage(err), variant: 'destructive' });
      onClose();
    } finally {
      if (!silent) setLoading(false);
    }
  }, [toast, onClose]);

  useEffect(() => { if (poId) void load(poId); }, [poId, load]);

  const runAction = async (action: string, reason?: string) => {
    if (!detail) return;
    setBusyAction(action);
    try {
      const res = await apiPatch<{ result: { status: string; code: string } }>(`/api/purchases/${detail.id}`, { action, reason: reason ?? null });
      toast({ title: `${res.result.code} — ${res.result.status.replaceAll('_', ' ').toLowerCase()}`, description: `Purchase order is now ${res.result.status.replaceAll('_', ' ').toLowerCase()}.` });
      await load(detail.id, true);
      onChanged();
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusyAction(null);
      setConfirmAction(null);
    }
  };

  const submitReject = async () => {
    if (rejectReason.trim().length < 3) {
      toast({ title: 'Reason required', description: 'Explain why this order is being rejected.', variant: 'destructive' });
      return;
    }
    setBusyAction('reject');
    try {
      const res = await apiPatch<{ result: { status: string; code: string } }>(`/api/purchases/${detail!.id}`, { action: 'reject', reason: rejectReason.trim() });
      toast({ title: `${res.result.code} rejected`, description: 'The supplier order was rejected.' });
      setRejectOpen(false);
      setRejectReason('');
      await load(detail!.id, true);
      onChanged();
    } catch (err) {
      toast({ title: 'Could not reject', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  // ---- action visibility (approval separation enforced) ----
  const isCreator = !!detail && detail.createdById === user?.id;
  const canCreate = can(user, 'purchases.create');
  const canApprovePerm = can(user, 'purchases.approve');
  const canReceive = can(user, 'warehouse.receiving.create');
  const showSubmit = detail?.status === 'DRAFT' && (isCreator || canCreate);
  const showApprove = detail?.status === 'SUBMITTED' && canApprovePerm && (!isCreator || !!user?.isSuperAdmin);
  const showReject = detail?.status === 'SUBMITTED' && canApprovePerm;
  const showCancel = !!detail && ['DRAFT', 'SUBMITTED', 'APPROVED'].includes(detail.status) && canCreate && detail.goodsReceipts.length === 0;
  const showReceive = !!detail && ['APPROVED', 'PARTIALLY_RECEIVED'].includes(detail.status) && canReceive;

  return (
    <>
      <FormDialog
        open={!!poId}
        onOpenChange={(o) => { if (!o && !busyAction) onClose(); }}
        size="full"
        icon={<Truck className="h-5 w-5" />}
        title={detail ? `Purchase order ${detail.code}` : 'Loading…'}
        description={detail ? `${detail.supplier.name} · raised by ${detail.createdByName ?? '—'}${detail.approvedByName ? ` · approved by ${detail.approvedByName}` : ''}` : undefined}
        footer={detail && (
          <div className="flex flex-wrap gap-2 justify-end w-full">
            {showReceive && (
              <Button onClick={() => setReceiveOpen(true)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <ClipboardCheck className="h-4 w-4 mr-1" /> Receive goods
              </Button>
            )}
            {showSubmit && (
              <Button variant="outline" disabled={!!busyAction} onClick={() => setConfirmAction({ action: 'submit', label: 'Submit for approval', description: 'The order will be locked for editing and sent for approval.' })}>
                Submit for approval
              </Button>
            )}
            {showApprove && (
              <Button variant="outline" className="text-emerald-700 border-emerald-200 hover:bg-emerald-50" disabled={!!busyAction} onClick={() => setConfirmAction({ action: 'approve', label: 'Approve order', description: 'Approving unlocks goods receiving against this order.' })}>
                Approve
              </Button>
            )}
            {showReject && (
              <Button variant="outline" className="text-amber-700 border-amber-200 hover:bg-amber-50" disabled={!!busyAction} onClick={() => setRejectOpen(true)}>
                Reject
              </Button>
            )}
            {showCancel && (
              <Button variant="outline" className="text-rose-600 border-rose-200 hover:bg-rose-50" disabled={!!busyAction} onClick={() => setConfirmAction({ action: 'cancel', label: 'Cancel order', description: 'This permanently cancels the order. Goods receipts make an order non-cancellable.' })}>
                Cancel PO
              </Button>
            )}
          </div>
        )}
      >
        {!detail ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Loading purchase order…</div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Status</p>
                <div className="mt-1"><StatusBadge status={detail.status} /></div>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Total</p>
                <p className="font-semibold mt-1"><Money minor={detail.total} /></p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Expected</p>
                <p className="font-medium mt-1">{detail.expectedDate ? formatDate(detail.expectedDate, false) : '—'}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Destination</p>
                <p className="font-medium mt-1 truncate">{detail.destinationLocation?.name ?? '—'}</p>
              </div>
            </div>
            {detail.notes && <p className="text-sm text-muted-foreground border-l-2 pl-3">{detail.notes}</p>}

            <div>
              <h4 className="text-sm font-semibold mb-2">Order lines</h4>
              <div className="border rounded-lg overflow-auto max-h-72">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 sticky top-0">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Product</th>
                      <th className="text-right font-medium px-3 py-2">Ordered</th>
                      <th className="text-right font-medium px-3 py-2">Received</th>
                      <th className="text-right font-medium px-3 py-2 hidden sm:table-cell">Unit cost</th>
                      <th className="text-right font-medium px-3 py-2">Line total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((l) => (
                      <tr key={l.id} className="border-t">
                        <td className="px-3 py-2">
                          <span className="font-medium">{l.productName}</span>
                          <span className="text-muted-foreground text-xs block">{l.sku}{l.trackBatches ? ' · batch-tracked' : ''}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.qtyOrdered}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${l.qtyReceived >= l.qtyOrdered ? 'text-emerald-700 font-medium' : ''}`}>{l.qtyReceived}</td>
                        <td className="px-3 py-2 text-right hidden sm:table-cell"><Money minor={l.unitCost} /></td>
                        <td className="px-3 py-2 text-right"><Money minor={l.lineTotal} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold mb-2">Goods receipts ({detail.goodsReceipts.length})</h4>
              {detail.goodsReceipts.length === 0 ? (
                <p className="text-sm text-muted-foreground py-3 border border-dashed rounded-lg text-center">No goods received against this order yet.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-52">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">GR #</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Into</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">By</th>
                        <th className="text-left font-medium px-3 py-2">Date</th>
                        <th className="text-right font-medium px-3 py-2">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.goodsReceipts.map((gr) => (
                        <tr key={gr.id} className="border-t">
                          <td className="px-3 py-2 font-medium">{gr.code}</td>
                          <td className="px-3 py-2 hidden sm:table-cell">{gr.locationName}</td>
                          <td className="px-3 py-2 hidden sm:table-cell">{gr.receivedByName ?? '—'}</td>
                          <td className="px-3 py-2 text-muted-foreground">{formatDate(gr.receivedAt)}</td>
                          <td className="px-3 py-2 text-right"><Money minor={gr.total} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </FormDialog>

      {/* lifecycle confirmations */}
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
        title={confirmAction?.label ?? ''}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.label}
        destructive={confirmAction?.action === 'cancel'}
        onConfirm={() => { if (confirmAction) runAction(confirmAction.action); }}
      />

      {/* reject with reason */}
      <FormDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject purchase order"
        description={`Rejecting ${detail?.code ?? ''}. A reason is required and is written to the audit log.`}
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={busyAction === 'reject'}>Cancel</Button>
            <Button onClick={submitReject} disabled={busyAction === 'reject'} className="bg-amber-600 hover:bg-amber-700 text-white">
              {busyAction === 'reject' ? 'Rejecting…' : 'Reject order'}
            </Button>
          </div>
        }
      >
        <Field label="Reason" required hint="e.g. Pricing no longer competitive; reorder from alternate supplier.">
          <Textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Why is this order being rejected?" autoFocus />
        </Field>
      </FormDialog>

      {/* receive goods */}
      <ReceiveDialog
        open={receiveOpen}
        onOpenChange={setReceiveOpen}
        detail={detail}
        onDone={() => { if (detail) { void load(detail.id, true); onChanged(); } }}
      />
    </>
  );
}

// ---------- receive goods dialog ----------

type ReceiveLineState = {
  poLineId: string;
  productName: string; sku: string; trackBatches: boolean;
  qtyOrdered: number; qtyAlreadyReceived: number; remaining: number; defaultCost: number;
  qtyReceived: number; qtyRejected: number; rejectReason: string;
  batchNumber: string; expiryDate: string; mfgDate: string; unitCost: number;
};

function ReceiveDialog({ open, onOpenChange, detail, onDone }: {
  open: boolean; onOpenChange: (o: boolean) => void; detail: PODetail | null; onDone: () => void;
}) {
  const { toast } = useToast();
  const locations = useOptions<LocationOpt>(open ? '/api/purchases/locations' : null);
  const [locationId, setLocationId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<ReceiveLineState[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && detail) {
      setLocationId(detail.destinationLocation?.id ?? '');
      setNotes('');
      setLines(detail.lines
        .filter((l) => l.qtyReceived < l.qtyOrdered)
        .map((l) => ({
          poLineId: l.id,
          productName: l.productName,
          sku: l.sku,
          trackBatches: l.trackBatches,
          qtyOrdered: l.qtyOrdered,
          qtyAlreadyReceived: l.qtyReceived,
          remaining: l.qtyOrdered - l.qtyReceived,
          defaultCost: l.unitCost,
          qtyReceived: l.qtyOrdered - l.qtyReceived,
          qtyRejected: 0,
          rejectReason: '',
          batchNumber: '',
          expiryDate: '',
          mfgDate: '',
          unitCost: l.unitCost,
        })));
    }
  }, [open, detail]);

  const update = (poLineId: string, patch: Partial<ReceiveLineState>) =>
    setLines((ls) => ls.map((l) => (l.poLineId === poLineId ? { ...l, ...patch } : l)));

  const submit = async () => {
    if (!detail) return;
    if (!locationId) {
      toast({ title: 'Location required', description: 'Choose the location goods are arriving into.', variant: 'destructive' });
      return;
    }
    const active = lines.filter((l) => l.qtyReceived > 0);
    if (active.length === 0) {
      toast({ title: 'Nothing to receive', description: 'Enter a received quantity (greater than zero) for at least one line.', variant: 'destructive' });
      return;
    }
    const orphanReject = lines.find((l) => l.qtyReceived <= 0 && l.qtyRejected > 0);
    if (orphanReject) {
      toast({ title: 'Rejected without receipt', description: `${orphanReject.productName}: record rejections together with a received quantity on the same line.`, variant: 'destructive' });
      return;
    }
    const missingBatch = active.find((l) => l.trackBatches && l.qtyReceived > 0 && !l.batchNumber.trim());
    if (missingBatch) {
      toast({ title: 'Batch number required', description: `${missingBatch.productName} is batch/expiry-tracked — enter the batch number printed on the packaging.`, variant: 'destructive' });
      return;
    }
    const missingReason = active.find((l) => l.qtyRejected > 0 && !l.rejectReason.trim());
    if (missingReason) {
      toast({ title: 'Reject reason required', description: `State why ${missingReason.qtyRejected} unit(s) of ${missingReason.productName} were rejected.`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const res = await apiPost<{ grCode: string; poStatus: string; total: number }>(`/api/purchases/${detail.id}/receive`, {
        locationId,
        notes: notes.trim() || null,
        lines: active
          .filter((l) => l.qtyReceived > 0)
          .map((l) => ({
            poLineId: l.poLineId,
            qtyReceived: l.qtyReceived,
            qtyRejected: l.qtyRejected,
            rejectReason: l.rejectReason.trim() || null,
            batchNumber: l.batchNumber.trim() || null,
            expiryDate: l.expiryDate || null,
            mfgDate: l.mfgDate || null,
            unitCost: l.unitCost,
          })),
      });
      toast({
        title: `Goods received — ${res.grCode}`,
        description: `Stock updated. PO ${detail.code} is now ${res.poStatus.replaceAll('_', ' ').toLowerCase()} (receipt value GH₵ ${(res.total / 100).toFixed(2)}).`,
      });
      onOpenChange(false);
      onDone();
    } catch (err) {
      toast({ title: 'Could not record receipt', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="2xl"
      title="Receive goods"
      description={detail ? `Record delivery against ${detail.code} from ${detail.supplier.name}.` : undefined}
      footer={
        <div className="flex gap-2 justify-end w-full">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            {saving ? 'Posting receipt…' : 'Post goods receipt'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Receiving location" required hint="Stock is booked into this location immediately.">
            <Select value={locationId} onValueChange={setLocationId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder={locations.loading ? 'Loading…' : 'Choose location'} /></SelectTrigger>
              <SelectContent>
                {locations.items.map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.name}{l.warehouseName ? ` · ${l.warehouseName}` : l.branchName ? ` · ${l.branchName}` : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Delivery notes">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Waybill 4482, driver Kofi" />
          </Field>
        </div>

        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 border border-dashed rounded-lg text-center">All lines of this order are already fully received.</p>
        ) : (
          <div className="space-y-2">
            {lines.map((l) => (
              <div key={l.poLineId} className="border rounded-lg p-3 bg-card space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <p className="font-medium text-sm">{l.productName}</p>
                    <p className="text-xs text-muted-foreground">{l.sku} · {l.remaining} of {l.qtyOrdered} still outstanding</p>
                  </div>
                  {l.trackBatches && <Badge2 tone="amber">batch / expiry tracked</Badge2>}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <Field label="Qty received">
                    <Input type="number" min={0} max={l.remaining + Math.max(1, Math.floor(l.qtyOrdered * 0.05))} value={l.qtyReceived}
                      onChange={(e) => update(l.poLineId, { qtyReceived: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
                  </Field>
                  <Field label="Qty rejected">
                    <Input type="number" min={0} value={l.qtyRejected}
                      onChange={(e) => update(l.poLineId, { qtyRejected: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
                  </Field>
                  <div className="col-span-2">
                    <Field label="Unit cost">
                      <MoneyInput value={l.unitCost} onChange={(v) => update(l.poLineId, { unitCost: v })} />
                    </Field>
                  </div>
                </div>
                {l.qtyRejected > 0 && (
                  <Field label="Reject reason" required>
                    <Input value={l.rejectReason} onChange={(e) => update(l.poLineId, { rejectReason: e.target.value })} placeholder="e.g. Torn packaging" />
                  </Field>
                )}
                {l.trackBatches && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Field label="Batch number" required hint="As printed on the pack.">
                      <Input value={l.batchNumber} onChange={(e) => update(l.poLineId, { batchNumber: e.target.value })} placeholder="e.g. B-2027-06A" />
                    </Field>
                    <Field label="Expiry date">
                      <Input type="date" value={l.expiryDate} onChange={(e) => update(l.poLineId, { expiryDate: e.target.value })} />
                    </Field>
                    <Field label="Mfg. date">
                      <Input type="date" value={l.mfgDate} onChange={(e) => update(l.poLineId, { mfgDate: e.target.value })} />
                    </Field>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Tab 2: goods receipts
// =====================================================================

function GoodsReceiptsTab() {
  const list = useList<GRRow>('/api/goods-receipts');
  const [selected, setSelected] = useState<GRRow | null>(null);

  const columns: Column<GRRow>[] = [
    { key: 'code', header: 'GR #', render: (r) => <span className="font-medium">{r.code}</span> },
    { key: 'po', header: 'PO', render: (r) => r.purchaseOrderCode ?? <span className="text-muted-foreground">direct</span> },
    { key: 'supplier', header: 'Supplier', className: 'hidden sm:table-cell', render: (r) => <span className="truncate block max-w-[170px]">{r.supplierName}</span> },
    { key: 'location', header: 'Location', className: 'hidden lg:table-cell', render: (r) => <span className="text-muted-foreground">{r.locationName}</span> },
    { key: 'total', header: 'Total', className: 'text-right', render: (r) => <Money minor={r.total} /> },
    { key: 'by', header: 'By', className: 'hidden md:table-cell', render: (r) => r.receivedByName ?? '—' },
    { key: 'date', header: 'Received', className: 'hidden sm:table-cell', render: (r) => <span className="text-muted-foreground">{formatDate(r.receivedAt)}</span> },
  ];

  return (
    <div>
      <div className="mb-3">
        <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by GR number, PO number or supplier…" />
      </div>
      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={setSelected}
        empty={<EmptyState title="No goods receipts yet" description="Receipts appear here as soon as deliveries are booked against approved purchase orders." />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      <FormDialog
        open={!!selected}
        onOpenChange={(o) => { if (!o) setSelected(null); }}
        size="full"
        icon={<PackageCheck className="h-5 w-5" />}
        title={selected ? `Goods receipt ${selected.code}` : ''}
        description={selected ? `${selected.supplierName} → ${selected.locationName}${selected.purchaseOrderCode ? ` · PO ${selected.purchaseOrderCode}` : ''}` : undefined}
      >
        {selected && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Received</p>
                <p className="font-medium mt-1">{formatDate(selected.receivedAt)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">By</p>
                <p className="font-medium mt-1">{selected.receivedByName ?? '—'}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Lines</p>
                <p className="font-medium mt-1">{selected.lineCount}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground uppercase">Total value</p>
                <p className="font-semibold mt-1"><Money minor={selected.total} /></p>
              </div>
            </div>
            {selected.notes && <p className="text-sm text-muted-foreground border-l-2 pl-3">{selected.notes}</p>}
            <div className="border rounded-lg overflow-auto max-h-72">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 sticky top-0">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Product</th>
                    <th className="text-right font-medium px-3 py-2">Received</th>
                    <th className="text-right font-medium px-3 py-2 hidden sm:table-cell">Rejected</th>
                    <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Batch</th>
                    <th className="text-left font-medium px-3 py-2 hidden md:table-cell">Expiry</th>
                    <th className="text-right font-medium px-3 py-2">Unit cost</th>
                    <th className="text-right font-medium px-3 py-2">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.lines.map((l) => (
                    <tr key={l.id} className="border-t">
                      <td className="px-3 py-2">
                        <span className="font-medium">{l.productName}</span>
                        <span className="text-muted-foreground text-xs block">{l.sku}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.qtyReceived}</td>
                      <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">
                        {l.qtyRejected > 0 ? <span className="text-rose-600">{l.qtyRejected}</span> : '0'}
                        {l.qtyRejected > 0 && l.rejectReason && <span className="text-xs text-muted-foreground block">{l.rejectReason}</span>}
                      </td>
                      <td className="px-3 py-2 hidden sm:table-cell">{l.batchNumber ?? '—'}</td>
                      <td className="px-3 py-2 hidden md:table-cell text-muted-foreground">{l.expiryDate ? formatDate(l.expiryDate, false) : '—'}</td>
                      <td className="px-3 py-2 text-right"><Money minor={l.unitCost} /></td>
                      <td className="px-3 py-2 text-right"><Money minor={l.lineTotal} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </FormDialog>
    </div>
  );
}
