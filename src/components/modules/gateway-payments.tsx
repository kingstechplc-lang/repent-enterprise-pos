'use client';
// Repent Enterprise — Online Payments administration (Paystack): every gateway
// attempt with reference, method, amount, status, verification source, refund
// state and reconciliation counters; manual re-verification, refunds (provider-
// confirmed only) and the pending-payment reconciliation sweep.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost, apiPatch, errorMessage, qs } from '@/lib/api-client';
import { formatMoney } from '@/lib/money';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, Badge2, Loading, EmptyState, ConfirmDialog, type Column,
} from '../app/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  ShieldCheck, RefreshCw, Receipt, Search, Undo2, Ban, Clock3, XCircle, RotateCcw,
  AlertTriangle, Wallet, ExternalLink,
} from 'lucide-react';

type RefundRow = {
  id: string; amount: number; status: string; providerRef: string | null;
  note: string | null; confirmedAt: string | null; createdAt: string;
};

type PaymentRow = {
  id: string;
  reference: string;
  provider: string;
  mode: string;
  channel: string | null;
  momoProvider: string | null;
  customerPhone: string | null;
  amount: number;
  currency: string;
  status: string;
  providerStatus: string | null;
  failureReason: string | null;
  displayText: string | null;
  createdAt: string;
  expiresAt: string;
  paidAt: string | null;
  verifiedAt: string | null;
  verifySource: string | null;
  lastCheckedAt: string | null;
  webhookCount: number;
  duplicateEvents: number;
  rawSnapshot: string | null;
  sale: { id: string; code: string; status: string; customer: string | null; cashier: string; branch: string } | null;
  // Stage 5: online-shop attempts collect for an order instead of a POS sale.
  shopOrder: { number: string; status: string; customer: string; fulfilment: string } | null;
  refunds: RefundRow[];
};

type Summary = {
  configured: boolean;
  byStatus: Record<string, { count: number; amount: number }>;
  successfulTotal: number;
  successfulCount: number;
  todaySuccessfulTotal: number;
  todaySuccessfulCount: number;
  webhookUrl: string;
};

const STATUS_TONE: Record<string, 'green' | 'amber' | 'rose' | 'slate' | 'sky' | 'navy' | 'gold'> = {
  successful: 'green', pending: 'amber', processing: 'sky', failed: 'rose',
  cancelled: 'slate', expired: 'gold', reversed: 'navy',
};

function StatusIcon({ status }: { status: string }) {
  if (status === 'successful') return <ShieldCheck className="h-3.5 w-3.5" aria-hidden />;
  if (status === 'pending') return <Clock3 className="h-3.5 w-3.5" aria-hidden />;
  if (status === 'processing') return <RefreshCw className="h-3.5 w-3.5" aria-hidden />;
  if (status === 'expired') return <RotateCcw className="h-3.5 w-3.5" aria-hidden />;
  if (status === 'reversed') return <Undo2 className="h-3.5 w-3.5" aria-hidden />;
  if (status === 'cancelled') return <Ban className="h-3.5 w-3.5" aria-hidden />;
  return <XCircle className="h-3.5 w-3.5" aria-hidden />;
}

function fmtDate(s: string | null) {
  return s ? new Date(s).toLocaleString('en-GB') : '—';
}

export default function GatewayPaymentsModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'payments.gateway.manage');

  const [items, setItems] = useState<PaymentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);

  const [detail, setDetail] = useState<PaymentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [reconcileConfirm, setReconcileConfirm] = useState(false);
  const [refundTarget, setRefundTarget] = useState<PaymentRow | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundNote, setRefundNote] = useState('');
  const [voidTarget, setVoidTarget] = useState<PaymentRow | null>(null);

  const load = useCallback(async (p = page) => {
    setLoading(true); setError(null);
    try {
      const data = await apiGet<any>(`/api/payments/paystack/admin${qs({ page: p, pageSize, q, status: status === 'all' ? '' : status })}`);
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
      setSummary(data.summary ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, q, status]);

  useEffect(() => { void load(page); }, [load]);

  async function reverify(row: PaymentRow) {
    setBusy(true);
    try {
      await apiPost('/api/payments/paystack/admin', { reference: row.reference });
      toast({ title: 'Checked with Paystack', description: `${row.reference} was re-verified server-side.` });
      await load();
      setDetail((d) => (d && d.id === row.id ? null : d)); // reopen fresh below
    } catch (err) {
      toast({ title: 'Re-verification failed', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  }

  async function runReconcile() {
    setBusy(true);
    try {
      const res = await apiPost<any>('/api/payments/paystack/reconcile');
      toast({
        title: 'Reconciliation sweep complete',
        description: `${res.checked} checked · ${res.completed} completed · ${res.failed} failed · ${res.expired + res.cancelled} closed · ${res.errors} errors.`,
      });
      await load();
    } catch (err) {
      toast({ title: 'Reconciliation failed', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); setReconcileConfirm(false); }
  }

  async function submitRefund() {
    if (!refundTarget) return;
    setBusy(true);
    try {
      const minor = Math.round(parseFloat(refundAmount || '0') * 100);
      const res = await apiPost<any>('/api/payments/paystack/refund', {
        reference: refundTarget.reference,
        amount: Number.isFinite(minor) && minor > 0 ? minor : null,
        note: refundNote || null,
      });
      toast({ title: 'Refund requested at Paystack', description: res.note });
      setRefundTarget(null); setRefundAmount(''); setRefundNote('');
      await load();
    } catch (err) {
      toast({ title: 'Refund failed', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  }

  async function checkRefundStatus(r: RefundRow) {
    setBusy(true);
    try {
      const res = await apiPatch<any>('/api/payments/paystack/refund', { refundId: r.id });
      toast({ title: 'Refund status', description: `Paystack reports: ${(res.refund?.status ?? 'pending')}.` });
      await load();
    } catch (err) {
      toast({ title: 'Could not check refund', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); }
  }

  async function voidAttempt(row: PaymentRow) {
    setBusy(true);
    try {
      await apiPost('/api/payments/paystack/cancel', { reference: row.reference });
      toast({ title: 'Attempt cancelled', description: `${row.reference} closed as cancelled — the unpaid sale can still be retried.` });
      await load();
      setDetail(null);
    } catch (err) {
      toast({ title: 'Could not cancel', description: errorMessage(err), variant: 'destructive' });
    } finally { setBusy(false); setVoidTarget(null); }
  }

  const columns: Column<PaymentRow>[] = [
    {
      key: 'reference', header: 'Reference / Sale',
      render: (row) => (
        <div className="min-w-0">
          <p className="truncate font-mono text-xs font-semibold">{row.reference}</p>
          <p className="text-[11px] text-muted-foreground">
            {row.sale
              ? <>{row.sale.code} · {row.sale.cashier}</>
              : row.shopOrder
                ? <>Shop order {row.shopOrder.number} · {row.shopOrder.customer}</>
                : '—'}
          </p>
        </div>
      ),
    },
    {
      key: 'method', header: 'Method',
      render: (row) => (
        <div>
          <p className="text-xs font-medium">
            {row.channel === 'mobile_money'
              ? `${row.momoProvider ?? 'Mobile Money'}${row.customerPhone ? ` · ${row.customerPhone}` : ''}`
              : row.mode === 'checkout' ? 'Hosted checkout' : row.channel ?? '—'}
          </p>
          <p className="text-[11px] text-muted-foreground">Paystack{row.providerStatus ? ` · ${row.providerStatus}` : ''}</p>
        </div>
      ),
    },
    {
      key: 'amount', header: 'Amount',
      render: (row) => (
        <div className="text-right">
          <Money minor={row.amount} />
          {row.refunds.some((r) => r.status === 'processed') && (
            <p className="text-[11px] text-rose-700">refunded</p>
          )}
        </div>
      ),
      className: 'text-right',
    },
    {
      key: 'status', header: 'Status',
      render: (row) => (
        <Badge2 tone={STATUS_TONE[row.status] ?? 'slate'}>
          <StatusIcon status={row.status} />{row.status}
        </Badge2>
      ),
    },
    {
      key: 'verified', header: 'Verified',
      render: (row) => (
        <div className="text-[11px] text-muted-foreground">
          <p>{row.verifiedAt ? fmtDate(row.verifiedAt) : '—'}</p>
          <p>{row.verifySource ? `via ${row.verifySource}` : ''}{row.duplicateEvents > 0 ? ` · ${row.duplicateEvents} dup` : ''}</p>
        </div>
      ),
    },
    {
      key: 'created', header: 'Created',
      render: (row) => <span className="text-[11px] text-muted-foreground">{fmtDate(row.createdAt)}</span>,
    },
    {
      key: 'actions', header: '', className: 'text-right',
      render: (row) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="outline" onClick={() => setDetail(row)}>View</Button>
          {canManage && ['pending', 'processing'].includes(row.status) && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void reverify(row)}>
              <RefreshCw className="h-3.5 w-3.5 mr-1" />Re-verify
            </Button>
          )}
        </div>
      ),
    },
  ];

  const byStatus = summary?.byStatus ?? {};
  const pendingCount = (byStatus.pending?.count ?? 0) + (byStatus.processing?.count ?? 0);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader
        title="Online Payments"
        description="Paystack gateway transactions — POS MoMo & card checkout plus online-shop orders, server-verified before anything completes."
        actions={
          <>
            <Button variant="outline" onClick={() => void load()}>
              <RefreshCw className="h-4 w-4 mr-2" />Refresh
            </Button>
            {canManage && (
              <Button className="bg-navy-800 hover:bg-navy-900 text-white" disabled={busy} onClick={() => setReconcileConfirm(true)}>
                <Search className="h-4 w-4 mr-2" />Reconcile pending
              </Button>
            )}
          </>
        }
      />

      {/* Configuration honesty banner */}
      {summary && !summary.configured && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" aria-hidden /> Paystack is not configured on this deployment</p>
          <p className="mt-1 text-[13px]">
            The full integration is implemented and enforced (amounts from server records, verified state machine, signed webhooks, refunds, reconciliation) but no live
            collection can happen until <strong>PAYSTACK_SECRET_KEY</strong> is set. Follow docs/PAYSTACK_INTEGRATION.md for merchant onboarding, test keys, webhook
            registration and Vercel environment setup. Cash, and manually recorded MoMo, card and bank payments, continue to work exactly as before.
          </p>
        </div>
      )}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Collected today', value: formatMoney(summary?.todaySuccessfulTotal ?? 0), sub: `${summary?.todaySuccessfulCount ?? 0} payment(s)`, tone: 'text-emerald-700' },
          { label: 'Collected (all time)', value: formatMoney(summary?.successfulTotal ?? 0), sub: `${summary?.successfulCount ?? 0} payment(s)`, tone: 'text-emerald-700' },
          { label: 'Awaiting confirmation', value: String(pendingCount), sub: 'pending / processing', tone: pendingCount > 0 ? 'text-amber-700' : 'text-muted-foreground' },
          { label: 'Failed / expired', value: String((byStatus.failed?.count ?? 0) + (byStatus.expired?.count ?? 0)), sub: 'retry or reconcile', tone: 'text-rose-700' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-lg border bg-card p-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{kpi.label}</p>
            <p className={`mt-1 text-lg font-bold tabular-nums ${kpi.tone}`}>{kpi.value}</p>
            <p className="text-[11px] text-muted-foreground">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }}
          placeholder="Search reference, sale/order code or phone…" className="sm:max-w-xs"
          aria-label="Search payments"
        />
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {['pending', 'processing', 'successful', 'failed', 'cancelled', 'expired', 'reversed'].map((s) => (
              <SelectItem key={s} value={s}>{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <Loading rows={8} />
      ) : error ? (
        <EmptyState title="Could not load payments" description={error} />
      ) : (
        <DataTable
          columns={columns}
          rows={items}
          pagination={{
            page, totalPages: Math.max(1, Math.ceil(total / pageSize)), onPage: setPage,
            total, pageSize, from: total === 0 ? 0 : (page - 1) * pageSize + 1, to: Math.min(page * pageSize, total),
          }}
          empty={<EmptyState title="No online payments yet" description="Gateway attempts appear here as soon as a cashier requests a Paystack MoMo or card payment." />}
        />
      )}

      {/* Detail dialog */}
      {detail && (
        <Dialog open onOpenChange={(o) => { if (!o) setDetail(null); }}>
          <DialogContent className="max-w-lg">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-semibold">{detail.reference}</p>
                  <p className="text-xs text-muted-foreground">
                    {detail.sale
                      ? <>Sale {detail.sale.code} · {detail.sale.cashier} · {detail.sale.branch} · customer {detail.sale.customer ?? 'walk-in'}</>
                      : detail.shopOrder
                        ? <>Shop order {detail.shopOrder.number} · {detail.shopOrder.customer} · {detail.shopOrder.fulfilment === 'DELIVERY' ? 'delivery' : 'pickup'} · {detail.shopOrder.status}</>
                        : 'No linked sale or order'}
                  </p>
                </div>
                <Badge2 tone={STATUS_TONE[detail.status] ?? 'slate'}><StatusIcon status={detail.status} />{detail.status}</Badge2>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-3 text-xs">
                <p><span className="text-muted-foreground">Amount:</span> <Money minor={detail.amount} /></p>
                <p><span className="text-muted-foreground">Currency:</span> {detail.currency}</p>
                <p><span className="text-muted-foreground">Mode:</span> {detail.mode === 'checkout' ? 'Hosted checkout' : 'MoMo charge'}</p>
                <p><span className="text-muted-foreground">Channel:</span> {detail.channel ?? '—'}{detail.momoProvider ? ` (${detail.momoProvider})` : ''}</p>
                <p><span className="text-muted-foreground">Phone:</span> {detail.customerPhone ?? '—'}</p>
                <p><span className="text-muted-foreground">Provider status:</span> {detail.providerStatus ?? '—'}</p>
                <p><span className="text-muted-foreground">Created:</span> {fmtDate(detail.createdAt)}</p>
                <p><span className="text-muted-foreground">Paid at:</span> {fmtDate(detail.paidAt)}</p>
                <p><span className="text-muted-foreground">Verified at:</span> {fmtDate(detail.verifiedAt)}</p>
                <p><span className="text-muted-foreground">Verified via:</span> {detail.verifySource ?? '—'}</p>
                <p><span className="text-muted-foreground">Webhooks received:</span> {detail.webhookCount}</p>
                <p><span className="text-muted-foreground">Duplicate events:</span> {detail.duplicateEvents}</p>
              </div>

              {detail.failureReason && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{detail.failureReason}</p>
              )}
              {detail.displayText && detail.status === 'processing' && (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{detail.displayText}</p>
              )}

              {/* Refunds */}
              {detail.refunds.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Refunds</p>
                  {detail.refunds.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                      <div>
                        <p><Money minor={r.amount} /> · <Badge2 tone={r.status === 'processed' ? 'green' : r.status === 'failed' ? 'rose' : 'amber'}>{r.status}</Badge2></p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {r.providerRef ? `Paystack refund ${r.providerRef}` : '—'} · {fmtDate(r.createdAt)}{r.confirmedAt ? ` · confirmed ${fmtDate(r.confirmedAt)}` : ''}
                        </p>
                        {r.note && <p className="text-[11px] text-muted-foreground">{r.note}</p>}
                      </div>
                      {canManage && r.status === 'pending' && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void checkRefundStatus(r)}>
                          <RefreshCw className="h-3.5 w-3.5 mr-1" />Check
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {detail.rawSnapshot && (
                <details className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">
                  <summary className="cursor-pointer font-medium">Last provider payload (trimmed)</summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-[10px] text-muted-foreground">{detail.rawSnapshot}</pre>
                </details>
              )}

              {canManage && (
                <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                  {['pending', 'processing'].includes(detail.status) && (
                    <>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setVoidTarget(detail)}>
                        <Ban className="h-3.5 w-3.5 mr-1" />Cancel attempt
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void reverify(detail)}>
                        <RefreshCw className="h-3.5 w-3.5 mr-1" />Re-verify with Paystack
                      </Button>
                    </>
                  )}
                  {detail.status === 'successful' && !detail.refunds.some((r) => r.status === 'processed' || r.status === 'pending') && (
                    <Button size="sm" className="bg-rose-600 hover:bg-rose-700 text-white" onClick={() => { setRefundAmount((detail.amount / 100).toFixed(2)); setRefundTarget(detail); }}>
                      <Undo2 className="h-3.5 w-3.5 mr-1" />Refund
                    </Button>
                  )}
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Refund dialog — amount + note (provider-confirmed status only) */}
      {refundTarget && (
        <Dialog open onOpenChange={(o) => { if (!o) setRefundTarget(null); }}>
          <DialogContent className="max-w-sm">
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold">Refund this payment</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {refundTarget.reference} · {refundTarget.sale?.code ?? (refundTarget.shopOrder ? `shop order ${refundTarget.shopOrder.number}` : 'no linked sale')} · collected <Money minor={refundTarget.amount} />.
                  The refund is requested at Paystack and recorded as PENDING — it is only marked processed when Paystack confirms it.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="refund-amount">Amount (GHS) — leave as-is for a full refund</Label>
                <Input id="refund-amount" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} inputMode="decimal" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="refund-note">Reason / note (audited)</Label>
                <Input id="refund-note" value={refundNote} onChange={(e) => setRefundNote(e.target.value)} placeholder="e.g. customer return RTR-…" />
              </div>
              <div className="flex justify-end gap-2 border-t pt-3">
                <Button variant="outline" disabled={busy} onClick={() => setRefundTarget(null)}>Cancel</Button>
                <Button className="bg-rose-600 hover:bg-rose-700 text-white" disabled={busy} onClick={() => void submitRefund()}>
                  <Undo2 className="h-3.5 w-3.5 mr-1" />{busy ? 'Requesting…' : 'Request refund'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Void attempt confirm */}
      <ConfirmDialog
        open={!!voidTarget} onOpenChange={(o) => { if (!o) setVoidTarget(null); }}
        title="Cancel this payment attempt?"
        description={voidTarget ? `${voidTarget.reference} is still pending/processing. Cancelling closes it; the unpaid sale can be retried later. If the customer actually pays after cancellation, the webhook / reconciliation will surface it for review.` : ''}
        confirmLabel="Cancel attempt"
        destructive
        onConfirm={() => { if (voidTarget) void voidAttempt(voidTarget); }}
      />

      {/* Reconcile confirm */}
      <ConfirmDialog
        open={reconcileConfirm} onOpenChange={setReconcileConfirm}
        title="Run reconciliation sweep?"
        description="Every live gateway attempt is re-verified against Paystack: delayed webhooks are recovered (pending sales complete automatically) and attempts past their expiry window are closed as expired. Safe to run any time — the state machine is exactly-once."
        confirmLabel="Reconcile now"
        onConfirm={() => void runReconcile()}
      />
    </div>
  );
}
