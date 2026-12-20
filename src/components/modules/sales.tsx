'use client';
// Repent Enterprise — Sales History module: receipt register with filters,
// full receipt detail dialog, printable receipts, and the return processing
// dialog (shared with the Returns module).
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import { apiGet, apiPost, qs, errorMessage } from '@/lib/api-client';
import { printReceipt } from '@/lib/print-receipt';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Badge2, SearchInput, FormDialog, Field, Money, GradientHeader,
  StatusBadge, formatDate, formatQty, EmptyState, useList, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import {
  Receipt, Printer, Undo2, Loader2, CalendarRange, Store, User, CreditCard, Wallet,
  CheckCircle2, CalendarClock, Users, Ban, Clock3, ShoppingBag,
} from 'lucide-react';

// ============================== Types =====================================

type SaleRow = {
  id: string;
  code: string;
  createdAt: string;
  branchName: string;
  storefrontName: string | null;
  cashierName: string;
  customerName: string | null;
  channel: string;
  status: string;
  total: number;
  paymentSummary: string;
  itemCount: number;
};

export type SaleLineDetail = {
  id: string;
  productName: string;
  sku: string;
  qty: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  qtyReturned: number;
  returnableQty: number;
  batchTracked: boolean;
};

export type SaleDetail = {
  id: string;
  code: string;
  createdAt: string;
  channel: string;
  status: string;
  source: string;
  note: string | null;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  paidTotal: number;
  changeDue: number;
  loyaltyPointsEarned: number;
  loyaltyPointsRedeemed: number;
  branch: { id: string; name: string; code: string; address?: string | null; phone?: string | null };
  storefrontName: string | null;
  cashier: { id: string; name: string };
  customer: { id: string; code: string; name: string; phone: string | null; email: string | null } | null;
  registerSession: {
    id: string;
    status: string;
    registerName: string;
    openedAt: string;
    closedAt: string | null;
    openingFloat: number;
    totals: { cash: number; card: number; momo: number; bank: number };
    operatorName: string;
  } | null;
  lines: SaleLineDetail[];
  payments: { id: string; method: string; amount: number; tendered: number | null; reference: string | null; status: string }[];
  returns: {
    id: string;
    code: string;
    createdAt: string;
    reason: string;
    refundMethod: string;
    refundTotal: number;
    restockQty: number;
    status: string;
    userName: string | null;
    approverName: string | null;
    lines: { id: string; productName: string; qty: number; unitPrice: number; lineTotal: number; restock: boolean; condition: string }[];
  }[];
  returnedTotal: number;
  netTotal: number;
};

export type ReturnResult = {
  id: string;
  code: string;
  createdAt: string;
  saleCode: string;
  reason: string;
  refundMethod: string;
  refundTotal: number;
  restockQty: number;
  status: string;
  userName: string | null;
  approverName: string | null;
  lines: { id: string; productName: string; sku: string; qty: number; unitPrice: number; lineTotal: number; restock: boolean; condition: string }[];
  saleStatusAfter: string;
  cashRefunded: number;
  loyaltyPointsReversed: number;
};

const REFUND_METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash from till',
  CREDIT_NOTE: 'Credit note (customer account)',
  ORIGINAL_METHOD: 'Original payment method',
};

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  MOMO: 'Mobile money',
  CARD: 'Card',
  BANK: 'Bank transfer',
};

const CONDITION_LABELS: Record<string, string> = {
  GOOD: 'Good — resellable',
  DAMAGED: 'Damaged',
  EXPIRED: 'Expired',
};

/** Print stylesheet: only the element with id="receipt-print" is printed. */
function PrintStyles() {
  return (
    <style>{`
      @media print {
        body * { visibility: hidden; }
        #receipt-print, #receipt-print * { visibility: visible; }
        #receipt-print {
          position: absolute; left: 0; top: 0; width: 100%;
          max-height: none; overflow: visible; border: none; box-shadow: none; margin: 0;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        @page { margin: 8mm; }
      }
      /* Receipt paper is always white — pin legible text colors even in dark mode. */
      #receipt-print { color: #1f2937; }
      #receipt-print .text-muted-foreground { color: #6b7280; }
      .receipt-print { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    `}</style>
  );
}

function receiptHeader(title: string, orgName: string): React.ReactNode {
  return (
    <div className="text-center">
      <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="mx-auto mb-1.5 h-12 w-auto" />
      <p className="text-sm font-bold uppercase tracking-wide">{orgName}</p>
      <p className="text-xs">{title}</p>
    </div>
  );
}

/** Relative time like "5 days ago" for the metadata panel. */
function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return formatDate(iso);
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} day${day === 1 ? '' : 's'} ago`;
  return formatDate(iso, false);
}

/** Status pill with leading icon — green check for completed, amber for returns, red for voids. */
function StatusPill({ status }: { status: string }) {
  const cfg: Record<string, { cls: string; icon: React.ReactNode }> = {
    COMPLETED: { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
    PARTIALLY_RETURNED: { cls: 'bg-amber-50 text-amber-700 border-amber-200', icon: <Undo2 className="h-3.5 w-3.5" /> },
    RETURNED: { cls: 'bg-amber-50 text-amber-700 border-amber-200', icon: <Undo2 className="h-3.5 w-3.5" /> },
    PENDING_PAYMENT: { cls: 'bg-gold-50 text-gold-800 border-gold-200', icon: <Clock3 className="h-3.5 w-3.5" /> },
    VOID: { cls: 'bg-rose-50 text-rose-700 border-rose-200', icon: <Ban className="h-3.5 w-3.5" /> },
    CANCELLED: { cls: 'bg-rose-50 text-rose-700 border-rose-200', icon: <Ban className="h-3.5 w-3.5" /> },
  };
  const c = cfg[status] ?? { cls: 'bg-slate-100 text-slate-700 border-slate-200', icon: <Clock3 className="h-3.5 w-3.5" /> };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${c.cls}`}>
      {c.icon}{status.replaceAll('_', ' ').toLowerCase()}
    </span>
  );
}

/** Metadata row for the right-hand panel: icon chip + caps label + value. */
function MetaRow({ icon, label, value, sub }: {
  icon: React.ReactNode; label: string; value: React.ReactNode; sub?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">{icon}</div>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="truncate text-sm font-medium">{value}</p>
        {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
      </div>
    </div>
  );
}

// ============================== Sale detail dialog ==========================

export function SaleDetailDialog({
  saleId, open, onOpenChange, onChanged,
}: {
  saleId: string | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChanged?: () => void;
}) {
  const { org, user } = useApp();
  const { toast } = useToast();
  const canRefund = can(user, 'sales.refund');
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);

  const load = useCallback(async () => {
    if (!saleId) return;
    setLoading(true);
    try {
      setSale(await apiGet<SaleDetail>(`/api/sales/${saleId}`));
    } catch (err) {
      toast({ title: 'Could not load receipt', description: errorMessage(err), variant: 'destructive' });
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  }, [saleId, toast, onOpenChange]);

  useEffect(() => {
    if (open) load();
    if (!open) setReturnOpen(false);
  }, [open, load]);

  const anyReturnable = !!sale?.lines.some((l) => l.returnableQty > 0);
  const returnAllowed = canRefund && anyReturnable && (sale?.status === 'COMPLETED' || sale?.status === 'PARTIALLY_RETURNED');
  const totalUnits = sale?.lines.reduce((s, l) => s + l.qty, 0) ?? 0;

  return (
    <>
      <Dialog open={open && !returnOpen} onOpenChange={onOpenChange}>
        <DialogContent aria-describedby={undefined} className="flex max-h-[92vh] w-full sm:max-w-3xl md:max-w-4xl flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
          <GradientHeader
            title={`Sale ${sale?.code ?? ''}`}
            description={sale ? `${sale.branch.name} · ${formatDate(sale.createdAt)}` : undefined}
            icon={<Receipt className="h-5 w-5" />}
          />
          <PrintStyles />

          <div className="min-h-0 flex-1 overflow-y-auto bg-muted/40 md:grid md:grid-cols-[1.2fr_1fr]" style={{ scrollbarWidth: 'thin' }}>
            {loading && !sale ? (
              <p className="text-sm text-muted-foreground py-8 text-center">Loading receipt…</p>
            ) : sale ? (
              <>
                {/* ============ Left column — receipt paper floating on gray backdrop ============ */}
                <div className="p-4 sm:p-5">
                <div id="receipt-print" className="receipt-print rounded-lg border bg-white p-5 shadow-sm sm:p-6 text-sm">
                  <div className="text-center">
                    <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="mx-auto mb-2 h-14 w-auto" />
                    <p className="text-sm font-bold uppercase tracking-widest">{org?.name ?? 'Repent Enterprise'}</p>
                    {sale.storefrontName && <p className="text-xs text-muted-foreground mt-0.5">{sale.storefrontName}</p>}
                    <p className="text-xs text-muted-foreground">{sale.branch.name}{sale.branch.address ? ` · ${sale.branch.address}` : ''}</p>
                    {sale.branch.phone && <p className="text-xs text-muted-foreground">Tel: {sale.branch.phone}</p>}
                  </div>
                  <Separator className="my-3" />
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between gap-3"><span className="text-muted-foreground">Receipt</span><span className="font-semibold">{sale.code}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-muted-foreground">Date</span><span className="font-medium">{formatDate(sale.createdAt)}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-muted-foreground">Cashier</span><span className="font-medium">{sale.cashier.name}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-muted-foreground">Customer</span><span className="font-medium">{sale.customer?.name ?? 'Walk-in'}</span></div>
                  </div>
                  <Separator className="my-3" />
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-1 font-medium">Item</th>
                        <th className="py-1 font-medium text-center">Qty</th>
                        <th className="py-1 font-medium text-right">Price</th>
                        <th className="py-1 font-medium text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sale.lines.map((l) => (
                        <tr key={l.id} className="border-b last:border-0 align-top">
                          <td className="py-1.5">
                            <p className="font-medium">{l.productName}</p>
                            <p className="text-muted-foreground">
                              {l.sku}
                              {l.qtyReturned > 0 && <span className="text-amber-700"> · {l.qtyReturned} returned</span>}
                              {l.returnableQty > 0 && <span className="text-emerald-700"> · {l.returnableQty} returnable</span>}
                            </p>
                          </td>
                          <td className="py-1.5 text-center tabular-nums">{formatQty(l.qty)}</td>
                          <td className="py-1.5 text-right tabular-nums"><Money minor={l.unitPrice} /></td>
                          <td className="py-1.5 text-right tabular-nums font-medium"><Money minor={l.lineTotal} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="my-3 border-t border-dashed" />
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="tabular-nums"><Money minor={sale.subtotal} /></span></div>
                    {sale.discountTotal > 0 && <div className="flex justify-between text-rose-700"><span>Discount</span><span className="tabular-nums">−<Money minor={sale.discountTotal} /></span></div>}
                    {sale.taxTotal > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Tax</span><span className="tabular-nums"><Money minor={sale.taxTotal} /></span></div>}
                    <div className="flex justify-between text-sm font-bold pt-1"><span>TOTAL</span><span className="tabular-nums"><Money minor={sale.total} /></span></div>
                  </div>
                  <div className="my-3 border-t border-dashed" />
                  <div className="text-xs space-y-1">
                    {sale.payments.map((p) => {
                      const over = p.method === 'CASH' && p.tendered != null && p.tendered > p.amount;
                      return (
                      <div key={p.id}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">{over ? 'Cash tendered' : `Paid (${METHOD_LABELS[p.method] ?? p.method.toLowerCase()})`}</span>
                          <span className="tabular-nums font-medium"><Money minor={over ? p.tendered! : p.amount} /></span>
                        </div>
                        {!over && p.reference && <p className="text-right text-[10px] text-muted-foreground">ref {p.reference}</p>}
                        {p.status !== 'COMPLETED' && p.status !== 'CONFIRMED' && (
                          <p className="flex justify-end"><StatusBadge status={p.status} /></p>
                        )}
                      </div>
                      );
                    })}
                    {sale.changeDue > 0 && <div className="flex justify-between font-semibold text-sm pt-0.5"><span>CHANGE</span><span className="tabular-nums"><Money minor={sale.changeDue} /></span></div>}
                    {sale.loyaltyPointsEarned > 0 && <p className="text-muted-foreground">Loyalty earned: {sale.loyaltyPointsEarned} pts</p>}
                    {sale.loyaltyPointsRedeemed > 0 && <p className="text-muted-foreground">Loyalty redeemed: {sale.loyaltyPointsRedeemed} pts</p>}
                    {sale.returnedTotal > 0 && (
                      <>
                        <div className="flex justify-between text-amber-700"><span>Refunded</span><span className="tabular-nums">−<Money minor={sale.returnedTotal} /></span></div>
                        <div className="flex justify-between font-medium"><span>Net after refunds</span><span className="tabular-nums"><Money minor={sale.netTotal} /></span></div>
                      </>
                    )}
                  </div>
                  {sale.returns.length > 0 && (
                    <>
                      <div className="my-3 border-t border-dashed" />
                      <div className="text-xs space-y-2">
                        <p className="font-medium">Returns on this receipt</p>
                        {sale.returns.map((r) => (
                          <div key={r.id} className="rounded border p-2">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <p className="font-semibold">{r.code}</p>
                              <span className="tabular-nums">−<Money minor={r.refundTotal} /></span>
                            </div>
                            <p className="text-muted-foreground">
                              {formatDate(r.createdAt)} · {REFUND_METHOD_LABELS[r.refundMethod] ?? r.refundMethod} · by {r.userName ?? '—'}
                              {r.approverName ? ` (approved by ${r.approverName})` : ''}
                            </p>
                            <p className="text-muted-foreground">{r.reason}</p>
                            <ul className="mt-1 space-y-0.5">
                              {r.lines.map((rl) => (
                                <li key={rl.id}>
                                  {rl.qty} × {rl.productName} — <Money minor={rl.lineTotal} /> · {rl.condition.toLowerCase()}{rl.restock ? ' · restocked' : ' · not restocked'}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                  <div className="my-3 border-t border-dashed" />
                  <p className="text-center text-xs italic text-muted-foreground">Thank you for shopping with us!</p>
                  {customFooterLines(org?.receiptFooter).map((l) => (
                    <p key={l} className="text-center text-[10px] text-muted-foreground">{l}</p>
                  ))}
                  {/* Permanent credit — always on every receipt, never editable */}
                  <p className="mt-1 text-center text-[10px] font-medium text-muted-foreground">{BRAND_CREDIT}</p>
                  <p className="mt-2 text-center text-muted-foreground">• • •</p>
                </div>
                </div>

                {/* ============ Right column — transaction metadata ============ */}
                <aside className="flex flex-col gap-5 border-t bg-muted/40 p-5 sm:p-6 md:border-t-0 md:border-l">
                  <div className="flex items-center justify-between gap-2">
                    <StatusPill status={sale.status} />
                    <span className="whitespace-nowrap text-xs text-muted-foreground">{timeAgo(sale.createdAt)}</span>
                  </div>
                  <div className="space-y-4">
                    <MetaRow icon={<User className="h-4 w-4" />} label="Cashier" value={sale.cashier.name} />
                    <MetaRow icon={<Store className="h-4 w-4" />} label="Branch" value={sale.branch.name} />
                    {sale.storefrontName && <MetaRow icon={<ShoppingBag className="h-4 w-4" />} label="Shop" value={sale.storefrontName} />}
                    <MetaRow icon={<Users className="h-4 w-4" />} label="Customer" value={sale.customer?.name ?? 'Walk-in customer'} />
                    <MetaRow icon={<CalendarClock className="h-4 w-4" />} label="Created" value={formatDate(sale.createdAt)} />
                    {sale.channel !== 'RETAIL' && (
                      <MetaRow icon={<CreditCard className="h-4 w-4" />} label="Channel" value={sale.channel.toLowerCase()} />
                    )}
                    {sale.registerSession && (
                      <MetaRow
                        icon={<Wallet className="h-4 w-4" />} label="Register"
                        value={sale.registerSession.registerName}
                        sub={<>Operator {sale.registerSession.operatorName} · <StatusBadge status={sale.registerSession.status} /></>}
                      />
                    )}
                  </div>
                  {sale.note && (
                    <div className="rounded-lg border bg-background p-3 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">Note: </span>{sale.note}
                    </div>
                  )}
                  <div className="mt-auto flex items-center justify-between gap-3 rounded-xl border bg-background p-4 shadow-sm">
                    <span className="text-sm text-muted-foreground">
                      {sale.lines.length} line{sale.lines.length === 1 ? '' : 's'} · {formatQty(totalUnits)} unit{totalUnits === 1 ? '' : 's'}
                    </span>
                    <span className="text-lg font-bold tabular-nums"><Money minor={sale.total} /></span>
                  </div>
                </aside>
              </>
            ) : null}
          </div>

          <div className="shrink-0 border-t bg-muted/60 px-5 sm:px-6 py-4">
            <DialogFooter>
              {sale && (
                <>
                  <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
                  <Button variant="outline" onClick={printReceipt}>
                    <Printer className="h-4 w-4" /> Print
                  </Button>
                  {canRefund && (
                    <Button variant="destructive" disabled={!returnAllowed} onClick={() => setReturnOpen(true)}>
                      <Undo2 className="h-4 w-4" /> Refund items
                    </Button>
                  )}
                </>
              )}
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <ReturnFormDialog
        saleId={saleId}
        open={returnOpen}
        onOpenChange={(o) => {
          setReturnOpen(o);
          if (!o) {
            load();
            onChanged?.();
          }
        }}
      />
    </>
  );
}

// ============================== Return form dialog ==========================

type RowState = { qty: number; restock: boolean; condition: string };

export function ReturnFormDialog({
  saleId, open, onOpenChange,
}: {
  saleId: string | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { user, org } = useApp();
  const { toast } = useToast();
  const canApproveRefunds = can(user, 'sales.refund.approve');
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState('ORIGINAL_METHOD');
  const [result, setResult] = useState<ReturnResult | null>(null);

  useEffect(() => {
    if (!open || !saleId) return;
    let cancel = false;
    setLoading(true);
    setResult(null);
    setReason('');
    setRefundMethod('ORIGINAL_METHOD');
    apiGet<SaleDetail>(`/api/sales/${saleId}`)
      .then((d) => {
        if (cancel) return;
        setSale(d);
        const init: Record<string, RowState> = {};
        for (const l of d.lines) {
          if (l.returnableQty > 0) init[l.id] = { qty: 0, restock: true, condition: 'GOOD' };
        }
        setRows(init);
      })
      .catch((err) => {
        toast({ title: 'Could not load receipt', description: errorMessage(err), variant: 'destructive' });
        onOpenChange(false);
      })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
  }, [open, saleId]);

  const returnableLines = useMemo(() => sale?.lines.filter((l) => l.returnableQty > 0) ?? [], [sale]);

  const previewTotal = useMemo(() => {
    if (!sale) return 0;
    return sale.lines.reduce((sum, l) => {
      const r = rows[l.id];
      if (!r || r.qty <= 0) return sum;
      return sum + Math.round((l.lineTotal / l.qty) * Math.min(r.qty, l.returnableQty));
    }, 0);
  }, [sale, rows]);

  const needsApproval = previewTotal > 20000;

  const updateRow = (lineId: string, patch: Partial<RowState>) =>
    setRows((prev) => ({ ...prev, [lineId]: { ...prev[lineId], ...patch } }));

  const submit = async () => {
    if (!sale) return;
    const lines = Object.entries(rows)
      .filter(([, r]) => r.qty > 0)
      .map(([saleLineId, r]) => ({ saleLineId, qty: r.qty, restock: r.restock, condition: r.condition }));
    if (lines.length === 0) {
      toast({ title: 'Nothing to return', description: 'Set a quantity for at least one line.', variant: 'destructive' });
      return;
    }
    if (reason.trim().length < 4) {
      toast({ title: 'Reason required', description: 'Describe why the goods are being returned (at least 4 characters).', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<ReturnResult>('/api/returns', {
        saleId: sale.id,
        lines,
        reason: reason.trim(),
        refundMethod,
      });
      setResult(res);
      toast({
        title: `Return ${res.code} processed`,
        description: `Refund ${res.refundMethod === 'CREDIT_NOTE' ? 'credited' : 'issued'} — receipt ${res.saleCode} is now ${res.saleStatusAfter.replaceAll('_', ' ').toLowerCase()}.`,
      });
    } catch (err) {
      toast({ title: 'Return failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <FormDialog
        open={open}
        onOpenChange={(o) => { if (!o) { setResult(null); onOpenChange(false); } }}
        title={`Refund receipt ${result.code}`}
        description="The return has been processed and posted."
        size="receipt"
        icon={<Undo2 className="h-5 w-5" />}
        footer={
          <>
            <Button variant="outline" onClick={printReceipt}><Printer className="h-4 w-4" /> Print</Button>
            <Button onClick={() => { setResult(null); onOpenChange(false); }}>Done</Button>
          </>
        }
      >
        <PrintStyles />
        <div id="receipt-print" className="receipt-print rounded-lg border bg-white p-4 text-sm">
          {receiptHeader('REFUND RECEIPT', 'Repent Enterprise')}
          <Separator className="my-3" />
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <p className="font-semibold">Refund: {result.code}</p>
            <p className="text-right">Date: {formatDate(result.createdAt)}</p>
            <p>Original receipt: <span className="font-medium">{result.saleCode}</span></p>
            <p className="text-right">By: {result.userName ?? '—'}{result.approverName ? ` (approved by ${result.approverName})` : ''}</p>
          </div>
          <Separator className="my-3" />
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-1 font-medium">Item</th>
                <th className="py-1 font-medium text-center">Qty</th>
                <th className="py-1 font-medium">Condition</th>
                <th className="py-1 font-medium text-right">Refund</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((l) => (
                <tr key={l.id} className="border-b last:border-0">
                  <td className="py-1.5 font-medium">{l.productName}</td>
                  <td className="py-1.5 text-center tabular-nums">{formatQty(l.qty)}</td>
                  <td className="py-1.5">{CONDITION_LABELS[l.condition] ?? l.condition}{l.restock ? ' · restocked' : ''}</td>
                  <td className="py-1.5 text-right tabular-nums"><Money minor={l.lineTotal} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Separator className="my-3" />
          <div className="space-y-1 text-xs">
            <div className="flex justify-between font-semibold text-sm">
              <span>Total refunded</span>
              <span className="tabular-nums"><Money minor={result.refundTotal} /></span>
            </div>
            <div className="flex justify-between"><span>Method</span><span>{REFUND_METHOD_LABELS[result.refundMethod] ?? result.refundMethod}</span></div>
            {result.cashRefunded > 0 && <div className="flex justify-between"><span>Cash from till</span><span className="tabular-nums"><Money minor={result.cashRefunded} /></span></div>}
            {result.loyaltyPointsReversed > 0 && <div className="flex justify-between"><span>Loyalty points reversed</span><span>{result.loyaltyPointsReversed} pts</span></div>}
            <div className="flex justify-between"><span>Receipt status now</span><span>{result.saleStatusAfter.replaceAll('_', ' ').toLowerCase()}</span></div>
          </div>
          <Separator className="my-3" />
          <p className="text-xs text-muted-foreground">Reason: {result.reason}</p>
          <Separator className="my-3" />
          {customFooterLines(org?.receiptFooter).map((l) => (
            <p key={l} className="text-center text-[10px] text-muted-foreground">{l}</p>
          ))}
          {/* Permanent credit — always on every receipt, never editable */}
          <p className="text-center text-[11px] font-medium text-muted-foreground">{BRAND_CREDIT}</p>
        </div>
      </FormDialog>
    );
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!busy) onOpenChange(o); }}
      title={`Process return${sale ? ` — ${sale.code}` : ''}`}
      description={sale ? `Refunds are proportional to the amount paid. ${sale.customer ? `Customer: ${sale.customer.name}.` : 'No customer attached — credit note refunds are unavailable.'}` : undefined}
      wide
      footer={
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 w-full">
          <div className="text-sm">
            <span className="text-muted-foreground">Refund total: </span>
            <span className="font-semibold"><Money minor={previewTotal} /></span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="destructive" disabled={busy || previewTotal <= 0} onClick={submit}>
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Processing…</> : <><Undo2 className="h-4 w-4" /> Process return</>}
            </Button>
          </div>
        </div>
      }
    >
      {loading || !sale ? (
        <p className="text-sm text-muted-foreground py-8 text-center">Loading receipt…</p>
      ) : returnableLines.length === 0 ? (
        <EmptyState title="Nothing left to return" description="Every line on this receipt has already been fully returned." />
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg border divide-y">
            {returnableLines.map((l) => {
              const r = rows[l.id] ?? { qty: 0, restock: true, condition: 'GOOD' };
              return (
                <div key={l.id} className="p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-sm">{l.productName}</p>
                      <p className="text-xs text-muted-foreground">
                        {l.sku} · paid <Money minor={l.unitPrice} />/unit · <span className="text-emerald-700 font-medium">{l.returnableQty} returnable</span>
                        {l.qtyReturned > 0 && <span> · {l.qtyReturned} already returned</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor={`qty-${l.id}`} className="sr-only">Quantity to return for {l.productName}</Label>
                      <Input
                        id={`qty-${l.id}`}
                        type="number" inputMode="numeric" min={0} max={l.returnableQty} value={r.qty === 0 ? '' : r.qty}
                        className="w-20 text-center" disabled={busy}
                        onChange={(e) => {
                          let v = parseInt(e.target.value || '0', 10);
                          if (Number.isNaN(v) || v < 0) v = 0;
                          if (v > l.returnableQty) v = l.returnableQty;
                          updateRow(l.id, { qty: v });
                        }}
                      />
                      <Button type="button" variant="outline" size="sm" disabled={busy || r.qty >= l.returnableQty} onClick={() => updateRow(l.id, { qty: l.returnableQty })}>All</Button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={r.restock} onCheckedChange={(v) => updateRow(l.id, { restock: v })} disabled={busy} aria-label={`Restock ${l.productName}`} />
                      <span className="text-muted-foreground">Restock</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">Condition</span>
                      <Select value={r.condition} onValueChange={(v) => updateRow(l.id, { condition: v })} disabled={busy}>
                        <SelectTrigger className="w-[180px] bg-background" aria-label={`Condition for ${l.productName}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {Object.entries(CONDITION_LABELS).map(([v, label]) => (
                            <SelectItem key={v} value={v}>{label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {r.qty > 0 && (
                      <span className="text-sm text-muted-foreground">
                        Refund: <span className="font-medium text-foreground"><Money minor={Math.round((l.lineTotal / l.qty) * r.qty)} /></span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Reason for return" required hint="Recorded on the return and the audit trail.">
              <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer returned unopened bag — bought the wrong size" disabled={busy} maxLength={500} />
            </Field>
            <Field label="Refund method" required hint={sale.customer ? undefined : 'Credit note requires a customer on the receipt.'}>
              <Select value={refundMethod} onValueChange={setRefundMethod} disabled={busy}>
                <SelectTrigger className="bg-background w-full" aria-label="Refund method"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CASH">Cash from till</SelectItem>
                  <SelectItem value="CREDIT_NOTE" disabled={!sale.customer}>Credit note (customer account)</SelectItem>
                  <SelectItem value="ORIGINAL_METHOD">Original payment method</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {needsApproval && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 p-3 text-sm">
              {canApproveRefunds ? (
                <>This refund exceeds GH₵ 200.00 — it will be recorded with your approval as <strong>{user?.name}</strong>.</>
              ) : (
                <>Refunds over GH₵ 200.00 require a manager with return approval authority. Yours will be rejected — ask a manager to process it.</>
              )}
            </div>
          )}
        </div>
      )}
    </FormDialog>
  );
}

// ============================== Sales history module ========================

export default function SalesModule() {
  const { user, branches, storefronts, activeStorefrontId } = useApp();
  const multiBranch = !user?.branchId && branches.length > 1;
  const [search, setSearch] = useState('');
  const [branchId, setBranchId] = useState('');
  const [channel, setChannel] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  // Shop context from the header selector (shop-bound users are forced server-side).
  const shopFilter = !user?.storefrontId && activeStorefrontId ? activeStorefrontId : undefined;
  const activeShop = storefronts.find((s) => s.id === ((user?.storefrontId ?? activeStorefrontId) || ''));

  const list = useList<SaleRow>('/api/sales', {
    branchId: branchId || undefined,
    storefrontId: shopFilter,
    channel: channel === 'ALL' ? undefined : channel,
    status: status === 'ALL' ? undefined : status,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => { list.setQ(search.trim()); list.setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const setFilter = (fn: () => void) => { fn(); list.setPage(1); };

  const columns: Column<SaleRow>[] = [
    {
      key: 'code', header: 'Receipt',
      render: (r) => (
        <div>
          <p className="font-semibold">{r.code}</p>
          <p className="text-xs text-muted-foreground">{r.channel.toLowerCase()}{r.customerName ? ` · ${r.customerName}` : ''}</p>
        </div>
      ),
    },
    { key: 'createdAt', header: 'Date', render: (r) => <span className="text-sm whitespace-nowrap">{formatDate(r.createdAt)}</span> },
    { key: 'branch', header: 'Branch', className: 'hidden md:table-cell', render: (r) => <span className="text-sm">{r.branchName}</span> },
    { key: 'shop', header: 'Shop', className: 'hidden xl:table-cell', render: (r) =>
      r.storefrontName ? <Badge2 tone="navy">{r.storefrontName}</Badge2> : <span className="text-xs text-muted-foreground">—</span>
    },
    { key: 'cashier', header: 'Cashier', className: 'hidden lg:table-cell', render: (r) => <span className="text-sm">{r.cashierName}</span> },
    { key: 'items', header: 'Items', className: 'text-center', render: (r) => <span className="tabular-nums text-sm">{formatQty(r.itemCount)}</span> },
    { key: 'paymentSummary', header: 'Paid via', className: 'hidden sm:table-cell', render: (r) => <Badge2 tone="sky">{r.paymentSummary}</Badge2> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'total', header: 'Total', className: 'text-right', render: (r) => <span className="font-semibold tabular-nums"><Money minor={r.total} /></span> },
  ];

  return (
    <div>
      <PageHeader
        title="Sales History"
        description={activeShop
          ? `Every receipt from ${activeShop.name} — other shops' sales stay private to their own cashiers.`
          : 'Every receipt across your branches, with returns and refunds.'}
        actions={<Badge2 tone="slate"><Receipt className="h-3.5 w-3.5 mr-1" />{list.total} receipt{list.total === 1 ? '' : 's'}</Badge2>}
      />

      <Card className="mb-4">
        <CardContent className="p-4 grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="xl:col-span-2">
            <Label htmlFor="sale-search">Search</Label>
            <div className="mt-1.5">
              <SearchInput value={search} onChange={setSearch} placeholder="Receipt code or customer…" />
            </div>
          </div>
          {multiBranch && (
            <div>
              <Label htmlFor="sale-branch">Branch</Label>
              <Select value={branchId || 'ALL'} onValueChange={(v) => setFilter(() => setBranchId(v === 'ALL' ? '' : v))}>
                <SelectTrigger id="sale-branch" className="mt-1.5 bg-background w-full" aria-label="Branch filter"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All branches</SelectItem>
                  {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label htmlFor="sale-channel">Channel</Label>
            <Select value={channel} onValueChange={(v) => setFilter(() => setChannel(v))}>
              <SelectTrigger id="sale-channel" className="mt-1.5 bg-background w-full" aria-label="Channel filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All channels</SelectItem>
                <SelectItem value="RETAIL">Retail</SelectItem>
                <SelectItem value="WHOLESALE">Wholesale</SelectItem>
                <SelectItem value="OUTREACH">Outreach</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="sale-status">Status</Label>
            <Select value={status} onValueChange={(v) => setFilter(() => setStatus(v))}>
              <SelectTrigger id="sale-status" className="mt-1.5 bg-background w-full" aria-label="Status filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                <SelectItem value="COMPLETED">Completed</SelectItem>
                <SelectItem value="PARTIALLY_RETURNED">Partially returned</SelectItem>
                <SelectItem value="RETURNED">Returned</SelectItem>
                <SelectItem value="VOID">Void</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="sale-dates"><CalendarRange className="inline h-3.5 w-3.5 mr-1" />Date range</Label>
            <div className="mt-1.5 flex flex-col sm:flex-row sm:items-center gap-2">
              <Input id="sale-dates" type="date" className="bg-background" value={dateFrom} max={dateTo || undefined}
                onChange={(e) => setFilter(() => setDateFrom(e.target.value))} aria-label="From date" />
              <span className="text-muted-foreground text-sm">→</span>
              <Input type="date" className="bg-background" value={dateTo} min={dateFrom || undefined}
                onChange={(e) => setFilter(() => setDateTo(e.target.value))} aria-label="To date" />
            </div>
          </div>
        </CardContent>
      </Card>

      <DataTable
        columns={columns}
        rows={list.items} disablePagination pagination={list.pagination}
        loading={list.loading}
        onRowClick={(r) => setDetailId(r.id)}
        empty={<EmptyState title="No sales found" description="No receipts match these filters yet. Sales appear here the moment they are completed at the POS." />}
      />

      <SaleDetailDialog
        saleId={detailId}
        open={!!detailId}
        onOpenChange={(o) => { if (!o) setDetailId(null); }}
        onChanged={list.refresh}
      />
    </div>
  );
}
