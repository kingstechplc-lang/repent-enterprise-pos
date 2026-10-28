'use client';
// Repent Enterprise — wholesale orders & quotations pipeline: filter tabs, order
// table, create dialog with live product search, detail with status stepper,
// events timeline and permission-gated lifecycle actions.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  formatDate, formatQty, Badge2, SearchInput, PaginationBar, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Plus, ClipboardList, Truck, PackageCheck, CheckCircle2, XCircle, Send, ThumbsUp, Boxes, Package, ArrowRight, FileText, Ban, HandCoins } from 'lucide-react';

// ---------- types ----------

type OrderRow = {
  id: string; code: string; type: string; status: string; customerName: string;
  fulfilment: string; total: number; paymentStatus: string; createdByName: string | null;
  createdAt: string; requestedDate: string | null; lineCount: number;
};

type OrderLine = {
  id: string; productId: string; productName: string; sku: string; unit: string | null;
  qty: number; unitPrice: number; discount: number; lineTotal: number;
  qtyPicked: number; qtyDispatched: number;
};

type OrderEvent = { id: string; fromStatus: string | null; toStatus: string; userName: string | null; note: string | null; createdAt: string };
type OrderInvoice = { id: string; number: string; status: string; total: number; amountPaid: number; dueDate: string | null; issuedAt: string };
type OrderPayment = { id: string; allocationId: string; amount: number; method: string; reference: string | null; receivedAt: string; receivedByName: string | null; invoiceNumber: string };

type OrderDetail = OrderRow & {
  notes: string | null; subtotal: number; discountTotal: number; taxTotal: number;
  paymentStatus: string; deliveredAt: string | null; invoicedAt: string | null;
  approvalRequired: boolean; approvalThresholdMinor: number;
  customer: { id: string; code: string; name: string; businessName: string | null; phone: string | null; email: string | null; creditLimit: number; creditTermsDays: number; deliveryAddress: string | null; priceList: { id: string; name: string } | null };
  sourceLocation: { id: string; code: string; name: string } | null;
  createdById: string | null; createdByName: string | null; approvedByName: string | null;
  pickedByName: string | null; packedByName: string | null; dispatchedByName: string | null;
  lines: OrderLine[]; events: OrderEvent[]; invoices: OrderInvoice[]; payments: OrderPayment[];
};

type CustomerOption = { id: string; name: string; businessName: string | null; code: string; wholesaleStatus: string };
type LocationOption = { id: string; code: string; name: string; branchName: string | null; warehouseName: string | null };
type ProductOption = { id: string; name: string; sku: string; wholesalePrice: number | null; retailPrice: number; unit: string | null; stockTotal: number; isActive?: boolean };

type DraftLine = { productId: string; name: string; sku: string; unit: string | null; wholesalePrice: number | null; retailPrice: number; qty: number; discount: number };

const TABS: { key: string; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'approval', label: 'To Approve' },
  { key: 'fulfilment', label: 'Fulfilment' },
  { key: 'dispatched', label: 'Dispatched' },
  { key: 'invoiced', label: 'Invoiced' },
];

const PIPELINE = ['DRAFT', 'QUOTED', 'SUBMITTED', 'APPROVED', 'PICKING', 'PACKED', 'DISPATCHED', 'DELIVERED', 'INVOICED', 'COMPLETED'];

function estimateMinor(p: ProductOption | { wholesalePrice: number | null; retailPrice: number }): number {
  return p.wholesalePrice ?? p.retailPrice;
}

// ---------- module ----------

export default function WholesaleOrdersModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canCreateOrder = can(user, 'wholesale.orders.create');
  const canCreateQuote = can(user, 'wholesale.quotes.create');

  const [group, setGroup] = useState('all');
  const list = useList<OrderRow>('/api/wholesale/orders', { group }, [group]);

  // ---- create dialog state ----
  const [createOpen, setCreateOpen] = useState(false);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [fType, setFType] = useState('ORDER');
  const [fCustomer, setFCustomer] = useState('');
  const [fFulfilment, setFFulfilment] = useState('PICKUP');
  const [fLocation, setFLocation] = useState('');
  const [fDate, setFDate] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);

  const openCreate = async () => {
    setCreateOpen(true);
    setFType(canCreateOrder ? 'ORDER' : 'QUOTE');
    setFCustomer(''); setFFulfilment('PICKUP'); setFLocation(''); setFDate(''); setFNotes(''); setLines([]);
    try {
      const [cust, locs] = await Promise.all([
        apiGet<{ items: CustomerOption[] }>('/api/wholesale/customers?pageSize=200'),
        apiGet<{ items: LocationOption[] }>('/api/warehouses/locations'),
      ]);
      setCustomers(cust.items.filter((c) => c.wholesaleStatus === 'ACTIVE'));
      setLocations(locs.items);
    } catch (err) {
      toast({ title: 'Could not load form data', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const addLine = (p: ProductOption) => {
    setLines((prev) => (prev.some((l) => l.productId === p.id) ? prev : [...prev, {
      productId: p.id, name: p.name, sku: p.sku, unit: p.unit,
      wholesalePrice: p.wholesalePrice, retailPrice: p.retailPrice, qty: 1, discount: 0,
    }]));
  };

  const estimateTotal = lines.reduce((s, l) => s + Math.max(0, estimateMinor(l) * l.qty - l.discount), 0);

  const submitCreate = async () => {
    if (!fCustomer) { toast({ title: 'Customer required', variant: 'destructive' }); return; }
    if (!fLocation) { toast({ title: 'Source location required', variant: 'destructive' }); return; }
    if (lines.length === 0) { toast({ title: 'Add at least one product line', variant: 'destructive' }); return; }
    if (lines.some((l) => l.qty <= 0)) { toast({ title: 'Quantities must be greater than zero', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const res = await apiPost<{ code: string; total: number }>('/api/wholesale/orders', {
        customerId: fCustomer,
        type: fType,
        fulfilment: fFulfilment,
        sourceLocationId: fLocation,
        requestedDate: fDate || null,
        notes: fNotes.trim() || null,
        lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, ...(l.discount > 0 ? { discount: l.discount } : {}) })),
      });
      toast({ title: `${fType === 'QUOTE' ? 'Quotation' : 'Order'} ${res.code} created`, description: `Resolved total: GH₵ ${(res.total / 100).toFixed(2)} (server-side pricing applied).` });
      setCreateOpen(false);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not create order', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  // ---- detail dialog ----
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const openDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await apiGet<OrderDetail>(`/api/wholesale/orders/${id}`));
    } catch (err) {
      toast({ title: 'Could not load order', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  const runAction = async (payload: Record<string, unknown>, successTitle: string) => {
    if (!detail) return null;
    try {
      const res = await apiPatch<{ result: Record<string, unknown>; order: OrderDetail }>(`/api/wholesale/orders/${detail.id}`, { action: payload.action, ...payload });
      setDetail(res.order);
      toast({ title: successTitle, description: `${res.order.code} — status: ${String(res.order.status).toLowerCase()}.` });
      list.refresh();
      return res;
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
      return null;
    }
  };

  // ---- small action dialogs ----
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [proofRef, setProofRef] = useState('');
  const [deliverNotes, setDeliverNotes] = useState('');
  const [pickOpen, setPickOpen] = useState(false);
  const [pickQtys, setPickQtys] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  const isCreatorOrSuper = !!user && (!!detail && (detail.createdById === user.id || user.isSuperAdmin));
  const canApprove = !!detail && can(user, 'wholesale.orders.approve') && (!detail.createdById || detail.createdById !== user?.id || user.isSuperAdmin);
  const cancellableStates = ['DRAFT', 'QUOTED', 'SUBMITTED', 'APPROVED', 'PICKING', 'PACKED'];
  const canCancel = !!detail && cancellableStates.includes(detail.status) &&
    ((isCreatorOrSuper && ['DRAFT', 'QUOTED'].includes(detail.status)) || can(user, 'wholesale.orders.approve'));

  const openPick = () => {
    if (!detail) return;
    const initial: Record<string, number> = {};
    for (const l of detail.lines) initial[l.id] = l.qtyPicked > 0 ? l.qtyPicked : l.qty;
    setPickQtys(initial);
    setPickOpen(true);
  };

  const submitPick = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await apiPatch<{ result: { picked: number; shortPicks: string[] }; order: OrderDetail }>(`/api/wholesale/orders/${detail.id}`, {
        action: 'record_pick',
        picks: detail.lines.map((l) => ({ lineId: l.id, qtyPicked: pickQtys[l.id] ?? 0 })),
      });
      setDetail(res.order);
      setPickOpen(false);
      toast({
        title: 'Pick recorded',
        description: res.result.shortPicks.length > 0 ? `Short pick: ${res.result.shortPicks.join('; ')}` : `${res.result.picked} units picked.`,
      });
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not record pick', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<OrderRow>[] = [
    {
      key: 'code', header: 'Code',
      render: (o) => (
        <div className="flex items-center gap-2">
          <span className="font-medium">{o.code}</span>
          <Badge2 tone={o.type === 'QUOTE' ? 'sky' : 'slate'}>{o.type === 'QUOTE' ? 'quote' : 'order'}</Badge2>
        </div>
      ),
    },
    { key: 'customer', header: 'Customer', render: (o) => <span className="truncate max-w-[180px] inline-block align-middle">{o.customerName}</span> },
    { key: 'status', header: 'Status', render: (o) => <StatusBadge status={o.status} /> },
    { key: 'fulfilment', header: 'Fulfilment', className: 'hidden lg:table-cell', render: (o) => <span className="text-muted-foreground capitalize">{o.fulfilment.toLowerCase()}</span> },
    {
      key: 'payment', header: 'Payment', className: 'hidden sm:table-cell',
      render: (o) => <StatusBadge status={o.paymentStatus === 'PARTIAL' ? 'PARTIALLY_PAID' : o.paymentStatus} />,
    },
    { key: 'total', header: 'Total', className: 'text-right', render: (o) => <Money minor={o.total} className="font-medium tabular-nums" /> },
    { key: 'lines', header: 'Lines', className: 'hidden md:table-cell text-right', render: (o) => <span className="tabular-nums">{o.lineCount}</span> },
    { key: 'created', header: 'Created', className: 'hidden xl:table-cell', render: (o) => <span className="text-muted-foreground text-xs">{formatDate(o.createdAt, false)}{o.createdByName ? ` · ${o.createdByName}` : ''}</span> },
  ];

  return (
    <div>
      <PageHeader
        title="Wholesale Orders"
        description="Quotation-to-fulfilment pipeline for business customers — picking, packing, dispatch, invoicing and settlement."
        actions={(canCreateOrder || canCreateQuote) && (
          <Button onClick={() => void openCreate()} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> New Order / Quote
          </Button>
        )}
      />

      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by order code or customer name…" />
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto pb-1 mb-3" role="tablist" aria-label="Order pipeline filters">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={group === t.key}
            onClick={() => setGroup(t.key)}
            className={`px-3 py-1.5 text-sm rounded-full whitespace-nowrap border transition-colors ${
              group === t.key ? 'bg-emerald-700 text-white border-emerald-700 font-medium' : 'bg-card text-muted-foreground hover:bg-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(o) => void openDetail(o.id)}
        empty={<EmptyState title="No orders in this view" description="Quotations and wholesale orders will appear here as your team creates them." />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      {/* ---- create dialog ---- */}
      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        size="2xl"
        title="New wholesale order or quotation"
        description="Prices are resolved by the server from the customer's price list when you save — the estimate below is indicative only."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submitCreate} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {saving ? 'Saving…' : 'Create'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Document type" required>
              <Select value={fType} onValueChange={setFType}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {canCreateOrder && <SelectItem value="ORDER">Order</SelectItem>}
                  {canCreateQuote && <SelectItem value="QUOTE">Quotation</SelectItem>}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Customer" required hint="Active wholesale accounts only.">
              <Select value={fCustomer || undefined} onValueChange={setFCustomer}>
                <SelectTrigger className="bg-background"><SelectValue placeholder="Select customer…" /></SelectTrigger>
                <SelectContent>
                  {customers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.businessName || c.name} ({c.code})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Fulfilment" required>
              <Select value={fFulfilment} onValueChange={setFFulfilment}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PICKUP">Customer pickup</SelectItem>
                  <SelectItem value="DELIVERY">Delivery</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Source location" required hint="Warehouse or branch the order fulfils from.">
              <Select value={fLocation || undefined} onValueChange={setFLocation}>
                <SelectTrigger className="bg-background"><SelectValue placeholder="Select location…" /></SelectTrigger>
                <SelectContent>
                  {locations.map((l) => (
                    <SelectItem key={l.id} value={l.id}>{l.warehouseName || l.branchName || ''} — {l.name} ({l.code})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Requested date">
              <Input type="date" value={fDate} onChange={(e) => setFDate(e.target.value)} />
            </Field>
            <Field label="Notes">
              <Input value={fNotes} onChange={(e) => setFNotes(e.target.value)} placeholder="Optional order notes…" />
            </Field>
          </div>

          <div className="border rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-1.5"><ClipboardList className="h-4 w-4" /> Lines</h3>
              <ProductSearch onPick={addLine} />
            </div>
            {lines.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center border border-dashed rounded-md">
                Search for products above to add lines. Final prices resolve on save.
              </p>
            ) : (
              <div className="space-y-2">
                {lines.map((l) => (
                  <div key={l.productId} className="flex flex-wrap items-center gap-2 border rounded-md p-2 bg-muted/20">
                    <div className="flex-1 min-w-[160px]">
                      <p className="text-sm font-medium truncate">{l.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {l.sku} · list price <Money minor={estimateMinor(l)} />
                      </p>
                    </div>
                    <div className="w-20">
                      <label className="text-[11px] text-muted-foreground">Qty</label>
                      <Input
                        type="number" min={1} value={l.qty}
                        onChange={(e) => setLines((prev) => prev.map((x) => x.productId === l.productId ? { ...x, qty: Math.max(1, parseInt(e.target.value, 10) || 1) } : x))}
                      />
                    </div>
                    <div className="w-28">
                      <label className="text-[11px] text-muted-foreground">Discount</label>
                      <MoneyInput
                        value={l.discount}
                        onChange={(v) => setLines((prev) => prev.map((x) => x.productId === l.productId ? { ...x, discount: Math.max(0, v) } : x))}
                      />
                    </div>
                    <div className="text-right min-w-[90px]">
                      <label className="text-[11px] text-muted-foreground">Est. line</label>
                      <p className="text-sm font-medium tabular-nums"><Money minor={Math.max(0, estimateMinor(l) * l.qty - l.discount)} /></p>
                    </div>
                    <Button
                      variant="ghost" size="icon" aria-label={`Remove ${l.name}`}
                      className="text-rose-600 hover:bg-rose-50"
                      onClick={() => setLines((prev) => prev.filter((x) => x.productId !== l.productId))}
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <div className="flex items-center justify-between pt-1">
                  <p className="text-xs text-muted-foreground">Estimated total (quantity breaks apply on save)</p>
                  <p className="text-sm font-semibold tabular-nums"><Money minor={estimateTotal} /></p>
                </div>
              </div>
            )}
          </div>
        </div>
      </FormDialog>

      {/* ---- detail dialog ---- */}
      <FormDialog
        open={!!detail || detailLoading}
        onOpenChange={(o) => { if (!o) setDetail(null); }}
        size="full"
        icon={<ClipboardList className="h-5 w-5" />}
        title={detail ? `${detail.code} — ${detail.customer.businessName || detail.customer.name}` : 'Loading…'}
        description={detail ? `${detail.type === 'QUOTE' ? 'Quotation' : 'Order'} · created ${formatDate(detail.createdAt)}${detail.createdByName ? ` by ${detail.createdByName}` : ''}` : undefined}
        footer={detail && (
          <div className="flex flex-wrap gap-2 justify-end w-full">
            {detail.status === 'DRAFT' && detail.type === 'QUOTE' && isCreatorOrSuper && (
              <Button variant="outline" onClick={() => void runAction({ action: 'send_quote' }, 'Quotation sent')}>
                <Send className="h-4 w-4 mr-1" /> Send quote
              </Button>
            )}
            {['DRAFT', 'QUOTED'].includes(detail.status) && isCreatorOrSuper && (
              <Button variant="outline" onClick={() => void runAction({ action: 'submit' }, 'Order submitted')}>
                <ThumbsUp className="h-4 w-4 mr-1" /> Customer confirmed
              </Button>
            )}
            {detail.status === 'SUBMITTED' && can(user, 'wholesale.orders.approve') && (
              <Button variant="outline" className="text-rose-600 border-rose-200 hover:bg-rose-50" onClick={() => { setRejectReason(''); setRejectOpen(true); }}>
                <XCircle className="h-4 w-4 mr-1" /> Reject
              </Button>
            )}
            {detail.status === 'SUBMITTED' && canApprove && (
              <Button onClick={() => void runAction({ action: 'approve' }, 'Approved')} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <CheckCircle2 className="h-4 w-4 mr-1" /> Approve{detail.type === 'QUOTE' ? ' & convert' : ''}
              </Button>
            )}
            {detail.status === 'APPROVED' && can(user, 'warehouse.picking.manage') && (
              <Button variant="outline" onClick={() => void runAction({ action: 'start_picking' }, 'Picking started')}>
                <Boxes className="h-4 w-4 mr-1" /> Start picking
              </Button>
            )}
            {detail.status === 'PICKING' && can(user, 'warehouse.picking.manage') && (
              <Button variant="outline" onClick={openPick}>
                <ClipboardList className="h-4 w-4 mr-1" /> Record pick
              </Button>
            )}
            {detail.status === 'PICKING' && can(user, 'warehouse.packing.manage') && (
              <Button variant="outline" onClick={() => void runAction({ action: 'pack' }, 'Order packed')}>
                <Package className="h-4 w-4 mr-1" /> Pack
              </Button>
            )}
            {detail.status === 'PACKED' && can(user, 'warehouse.dispatch.manage') && (
              <Button onClick={() => void runAction({ action: 'dispatch' }, 'Dispatched — stock deducted')} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <Truck className="h-4 w-4 mr-1" /> Dispatch
              </Button>
            )}
            {detail.status === 'DISPATCHED' && can(user, 'wholesale.delivery.manage') && (
              <Button variant="outline" onClick={() => { setProofRef(''); setDeliverNotes(''); setDeliverOpen(true); }}>
                <PackageCheck className="h-4 w-4 mr-1" /> Confirm delivery
              </Button>
            )}
            {['DISPATCHED', 'DELIVERED'].includes(detail.status) && can(user, 'wholesale.invoices.manage') && (
              <Button variant="outline" onClick={() => void runAction({ action: 'invoice' }, 'Invoice issued')}>
                <FileText className="h-4 w-4 mr-1" /> Invoice
              </Button>
            )}
            {detail.status === 'INVOICED' && can(user, 'wholesale.invoices.manage') && (
              <Button onClick={() => void runAction({ action: 'complete' }, 'Order completed')} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <CheckCircle2 className="h-4 w-4 mr-1" /> Complete
              </Button>
            )}
            {canCancel && (
              <Button variant="outline" className="text-rose-600 border-rose-200 hover:bg-rose-50" onClick={() => { setCancelReason(''); setCancelOpen(true); }}>
                <Ban className="h-4 w-4 mr-1" /> Cancel order
              </Button>
            )}
          </div>
        )}
      >
        {!detail ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Loading order…</div>
        ) : (
          <div className="space-y-4">
            {/* status stepper */}
            <StatusStepper detail={detail} />

            {detail.status === 'SUBMITTED' && detail.approvalRequired && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                Over the approval threshold (GH₵ {(detail.approvalThresholdMinor / 100).toFixed(2)}) — requires a wholesale approver.
              </p>
            )}

            {/* summary cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Total</p>
                <p className="font-semibold mt-0.5"><Money minor={detail.total} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Payment</p>
                <p className="font-semibold mt-0.5"><StatusBadge status={detail.paymentStatus === 'PARTIAL' ? 'PARTIALLY_PAID' : detail.paymentStatus} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Fulfilment</p>
                <p className="font-semibold mt-0.5 capitalize">{detail.fulfilment.toLowerCase()}</p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Lines</p>
                <p className="font-semibold mt-0.5">{detail.lines.length}</p>
              </CardContent></Card>
            </div>

            {/* info grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <p><span className="text-muted-foreground">Customer:</span> {detail.customer.businessName || detail.customer.name} ({detail.customer.code})</p>
              <p><span className="text-muted-foreground">Contact:</span> {detail.customer.phone ?? '—'}</p>
              <p><span className="text-muted-foreground">Price list:</span> {detail.customer.priceList?.name ?? 'Default (product wholesale prices)'}</p>
              <p><span className="text-muted-foreground">Source location:</span> {detail.sourceLocation ? `${detail.sourceLocation.name} (${detail.sourceLocation.code})` : '—'}</p>
              <p><span className="text-muted-foreground">Requested date:</span> {formatDate(detail.requestedDate, false)}</p>
              <p><span className="text-muted-foreground">Credit terms:</span> {detail.customer.creditTermsDays} days · limit <Money minor={detail.customer.creditLimit} /></p>
              {detail.approvedByName && <p><span className="text-muted-foreground">Approved by:</span> {detail.approvedByName}</p>}
              {detail.dispatchedByName && <p><span className="text-muted-foreground">Dispatched by:</span> {detail.dispatchedByName}</p>}
              {detail.deliveredAt && <p><span className="text-muted-foreground">Delivered:</span> {formatDate(detail.deliveredAt)}</p>}
              {detail.invoicedAt && <p><span className="text-muted-foreground">Invoiced:</span> {formatDate(detail.invoicedAt)}</p>}
              {detail.notes && <p className="sm:col-span-2"><span className="text-muted-foreground">Notes:</span> {detail.notes}</p>}
              <p className="sm:col-span-2 text-muted-foreground">
                Subtotal <Money minor={detail.subtotal} /> · discounts <Money minor={detail.discountTotal} /> · tax <Money minor={detail.taxTotal} />
              </p>
            </div>

            {/* lines */}
            <div>
              <h3 className="text-sm font-semibold mb-2">Lines</h3>
              <div className="border rounded-lg overflow-auto max-h-60">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 sticky top-0">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Product</th>
                      <th className="text-right font-medium px-3 py-2">Qty</th>
                      <th className="text-right font-medium px-3 py-2 hidden sm:table-cell">Unit price</th>
                      <th className="text-right font-medium px-3 py-2 hidden sm:table-cell">Discount</th>
                      <th className="text-right font-medium px-3 py-2">Line total</th>
                      <th className="text-right font-medium px-3 py-2 hidden md:table-cell">Picked / Dispatched</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((l) => (
                      <tr key={l.id} className="border-t">
                        <td className="px-3 py-2">
                          <p className="font-medium">{l.productName}</p>
                          <p className="text-xs text-muted-foreground">{l.sku}</p>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatQty(l.qty)}</td>
                        <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell"><Money minor={l.unitPrice} /></td>
                        <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell">{l.discount > 0 ? <Money minor={l.discount} /> : '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium"><Money minor={l.lineTotal} /></td>
                        <td className="px-3 py-2 text-right tabular-nums hidden md:table-cell text-muted-foreground">
                          {l.qtyPicked} / {l.qtyDispatched}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* invoices + payments */}
            {(detail.invoices.length > 0 || detail.payments.length > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><FileText className="h-4 w-4" /> Invoices</h3>
                  <div className="border rounded-lg overflow-auto max-h-48">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60 sticky top-0">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Number</th>
                          <th className="text-left font-medium px-3 py-2">Status</th>
                          <th className="text-right font-medium px-3 py-2">Total</th>
                          <th className="text-right font-medium px-3 py-2 hidden sm:table-cell">Paid</th>
                          <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Due</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.invoices.map((i) => (
                          <tr key={i.id} className="border-t">
                            <td className="px-3 py-2 font-medium">{i.number}</td>
                            <td className="px-3 py-2"><StatusBadge status={i.status} /></td>
                            <td className="px-3 py-2 text-right tabular-nums"><Money minor={i.total} /></td>
                            <td className="px-3 py-2 text-right tabular-nums hidden sm:table-cell"><Money minor={i.amountPaid} /></td>
                            <td className="px-3 py-2 hidden sm:table-cell text-muted-foreground">{formatDate(i.dueDate, false)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><HandCoins className="h-4 w-4" /> Payments applied</h3>
                  <div className="border rounded-lg overflow-auto max-h-48">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/60 sticky top-0">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Date</th>
                          <th className="text-left font-medium px-3 py-2">Method</th>
                          <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Invoice</th>
                          <th className="text-right font-medium px-3 py-2">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.payments.map((p) => (
                          <tr key={p.allocationId} className="border-t">
                            <td className="px-3 py-2 text-muted-foreground">{formatDate(p.receivedAt, false)}</td>
                            <td className="px-3 py-2"><Badge2 tone="sky">{p.method}</Badge2></td>
                            <td className="px-3 py-2 hidden sm:table-cell">{p.invoiceNumber}</td>
                            <td className="px-3 py-2 text-right tabular-nums"><Money minor={p.amount} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* events timeline */}
            <div>
              <h3 className="text-sm font-semibold mb-2">History</h3>
              <ol className="border-l-2 border-muted ml-2 space-y-3">
                {detail.events.map((e) => (
                  <li key={e.id} className="ml-3">
                    <span className="flex items-center gap-1.5 text-sm">
                      <ArrowRight className="h-3 w-3 text-muted-foreground" />
                      <StatusBadge status={e.toStatus} />
                      {e.fromStatus && <span className="text-xs text-muted-foreground">from {e.fromStatus.toLowerCase()}</span>}
                    </span>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {formatDate(e.createdAt)}{e.userName ? ` · ${e.userName}` : ''}{e.note ? ` — ${e.note}` : ''}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </FormDialog>

      {/* ---- record pick ---- */}
      <FormDialog
        open={pickOpen}
        onOpenChange={setPickOpen}
        title="Record pick"
        description="Enter the actual quantities picked. Short picks are allowed and recorded."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setPickOpen(false)} disabled={busy}>Cancel</Button>
            <Button onClick={submitPick} disabled={busy} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {busy ? 'Saving…' : 'Record pick'}
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          {detail?.lines.map((l) => (
            <div key={l.id} className="flex items-center gap-3 border rounded-md p-2">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{l.productName}</p>
                <p className="text-xs text-muted-foreground">ordered {l.qty}</p>
              </div>
              <div className="w-24">
                <Input
                  type="number" min={0} max={l.qty} value={pickQtys[l.id] ?? 0}
                  onChange={(e) => setPickQtys((prev) => ({ ...prev, [l.id]: Math.min(l.qty, Math.max(0, parseInt(e.target.value, 10) || 0)) }))}
                  aria-label={`Quantity picked for ${l.productName}`}
                />
              </div>
            </div>
          ))}
        </div>
      </FormDialog>

      {/* ---- confirm delivery ---- */}
      <FormDialog
        open={deliverOpen}
        onOpenChange={setDeliverOpen}
        title="Confirm delivery"
        description="Explicit confirmation that the customer received the goods."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setDeliverOpen(false)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
              onClick={async () => {
                setBusy(true);
                const res = await runAction({ action: 'deliver', proofRef: proofRef.trim() || null, notes: deliverNotes.trim() || null }, 'Delivery confirmed');
                setBusy(false);
                if (res) setDeliverOpen(false);
              }}
            >
              {busy ? 'Saving…' : 'Confirm delivery'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Proof of delivery reference" hint="e.g. signed waybill / POD number">
            <Input value={proofRef} onChange={(e) => setProofRef(e.target.value)} placeholder="POD-000123" />
          </Field>
          <Field label="Notes">
            <Textarea rows={2} value={deliverNotes} onChange={(e) => setDeliverNotes(e.target.value)} placeholder="Optional delivery notes…" />
          </Field>
        </div>
      </FormDialog>

      {/* ---- reject ---- */}
      <FormDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject order"
        description="The customer will be notified and the order will be closed as rejected."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setRejectOpen(false)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy}
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={async () => {
                if (rejectReason.trim().length < 3) {
                  toast({ title: 'Reason required', description: 'Enter a short rejection reason (at least 3 characters).', variant: 'destructive' });
                  return;
                }
                setBusy(true);
                const res = await runAction({ action: 'reject', reason: rejectReason.trim() }, 'Order rejected');
                setBusy(false);
                if (res) setRejectOpen(false);
              }}
            >
              {busy ? 'Rejecting…' : 'Reject order'}
            </Button>
          </div>
        }
      >
        <Field label="Reason" required>
          <Textarea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Credit terms not agreed…" />
        </Field>
      </FormDialog>

      {/* ---- cancel ---- */}
      <FormDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel order"
        description="Pre-dispatch cancellation — no stock has moved. A reason is required."
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={busy}>Back</Button>
            <Button
              disabled={busy}
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={async () => {
                if (cancelReason.trim().length < 3) {
                  toast({ title: 'Reason required', description: 'Enter a cancellation reason (at least 3 characters).', variant: 'destructive' });
                  return;
                }
                setBusy(true);
                const res = await runAction({ action: 'cancel', reason: cancelReason.trim() }, 'Order cancelled');
                setBusy(false);
                if (res) setCancelOpen(false);
              }}
            >
              {busy ? 'Cancelling…' : 'Cancel order'}
            </Button>
          </div>
        }
      >
        <Field label="Reason" required>
          <Textarea rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Customer changed the order…" />
        </Field>
      </FormDialog>
    </div>
  );
}

// ---------- status stepper ----------

function StatusStepper({ detail }: { detail: OrderDetail }) {
  const steps = useMemo(() => (detail.type === 'ORDER' ? PIPELINE.filter((s) => s !== 'QUOTED') : PIPELINE), [detail.type]);
  const terminal = detail.status === 'CANCELLED' || detail.status === 'REJECTED';
  const currentIdx = steps.indexOf(detail.status);
  return (
    <div>
      <div className="flex items-center gap-1 overflow-x-auto pb-1" aria-label="Order pipeline progress">
        {steps.map((s, i) => {
          const done = !terminal && currentIdx >= 0 && i < currentIdx;
          const current = !terminal && s === detail.status;
          return (
            <React.Fragment key={s}>
              {i > 0 && <span className={`h-0.5 w-3 sm:w-5 shrink-0 ${done ? 'bg-emerald-500' : 'bg-muted'}`} aria-hidden />}
              <span
                className={`flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${
                  current ? 'bg-emerald-700 text-white' : done ? 'bg-emerald-100 text-emerald-800' : 'bg-muted text-muted-foreground'
                }`}
                aria-current={current ? 'step' : undefined}
              >
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </span>
            </React.Fragment>
          );
        })}
      </div>
      {terminal && (
        <p className="mt-2"><StatusBadge status={detail.status} /></p>
      )}
    </div>
  );
}

// ---------- debounced product search ----------

function ProductSearch({ onPick }: { onPick: (p: ProductOption) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (q.trim().length < 2) {
        setResults([]);
        setOpen(false);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const data = await apiGet<{ items: ProductOption[] }>(`/api/products?pageSize=8&q=${encodeURIComponent(q.trim())}`);
        setResults(data.items.filter((p) => p.isActive));
        setOpen(true);
      } catch (err) {
        toast({ title: 'Product search failed', description: errorMessage(err), variant: 'destructive' });
      } finally {
        setLoading(false);
      }
    }, 350);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q]);

  return (
    <div className="relative w-full sm:w-64">
      <SearchInput value={q} onChange={(v) => { setQ(v); }} placeholder={loading ? 'Searching…' : 'Add product (search name / SKU)…'} />
      {open && results.length > 0 && (
        <div className="absolute z-30 mt-1 w-full bg-popover border rounded-lg shadow-lg max-h-64 overflow-y-auto">
          {results.map((p) => (
            <button
              key={p.id}
              className="w-full text-left px-3 py-2 hover:bg-muted/60 text-sm"
              onClick={() => {
                onPick(p);
                setQ('');
                setResults([]);
                setOpen(false);
              }}
            >
              <p className="font-medium truncate">{p.name}</p>
              <p className="text-xs text-muted-foreground">
                {p.sku} · wholesale <Money minor={estimateMinor(p)} /> · stock {formatQty(p.stockTotal)}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
