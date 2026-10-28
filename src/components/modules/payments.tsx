'use client';
// Repent Enterprise — registers & cash-up: register session history with
// reconciliation detail (expected vs counted cash, pay-ins/pay-outs, variance
// review). Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import { apiGet, errorMessage, qs } from '@/lib/api-client';
import { useApp } from '../app/store';
import {
  PageHeader, DataTable, Money, useList, FormDialog, Badge2,
  PaginationBar, formatDate, Loading, EmptyState, type Column,
} from '../app/shared';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertTriangle, Wallet } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type SessionRow = {
  id: string; status: string; register: string; branch: string; cashier: string;
  openedAt: string; closedAt: string | null;
  openingFloat: number; cashSales: number; cardTotal: number; momoTotal: number; bankTotal: number;
  payins: number; payouts: number; expectedCash: number | null;
  countedCash: number | null; variance: number | null; note: string | null;
};

type SessionDetail = SessionRow & {
  closedBy: string | null;
  salesCount: number;
  salesTotal: number;
  firstSale: { code: string; at: string } | null;
  lastSale: { code: string; at: string } | null;
  cashMovements: {
    id: string; type: string; amount: number; reason: string | null;
    expenseCategoryId: string | null; createdBy: string | null; createdAt: string;
  }[];
};

const VARIANCE_THRESHOLD = 5000; // GH₵ 50.00 in minor units
const VARIANCE_CRITICAL = 20000; // GH₵ 200.00 in minor units

function varianceTone(v: number | null): 'ok' | 'amber' | 'rose' {
  if (v === null) return 'ok';
  const a = Math.abs(v);
  if (a > VARIANCE_CRITICAL) return 'rose';
  if (a > VARIANCE_THRESHOLD) return 'amber';
  return 'ok';
}

function VarianceCell({ v }: { v: number | null }) {
  if (v === null) return <span className="text-muted-foreground">—</span>;
  const tone = varianceTone(v);
  if (tone === 'ok') return <Money minor={v} className="tabular-nums text-emerald-700" />;
  const cls = tone === 'rose' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800';
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 tabular-nums font-medium ${cls}`}>
      <AlertTriangle className="h-3 w-3" aria-hidden />
      <Money minor={v} />
    </span>
  );
}

// =====================================================================
// Module
// =====================================================================

export default function PaymentsModule() {
  const { user, branches } = useApp();
  const orgWide = !user?.branchId;
  const [statusFilter, setStatusFilter] = useState('all');
  const [branchId, setBranchId] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const list = useList<SessionRow>('/api/registers/sessions', {
    status: statusFilter === 'all' ? undefined : statusFilter,
    branchId: orgWide && branchId !== 'all' ? branchId : undefined,
  });

  const columns: Column<SessionRow>[] = [
    {
      key: 'register',
      header: 'Register',
      render: (r) => (
        <div>
          <p className="font-medium">{r.register}</p>
          <p className="text-xs text-muted-foreground">{r.branch}</p>
        </div>
      ),
    },
    { key: 'cashier', header: 'Cashier', className: 'hidden md:table-cell', render: (r) => r.cashier },
    {
      key: 'opened',
      header: 'Shift',
      render: (r) => (
        <div className="text-xs">
          <p className="whitespace-nowrap">{formatDate(r.openedAt)}</p>
          <p className="text-muted-foreground whitespace-nowrap">{r.closedAt ? `closed ${formatDate(r.closedAt)}` : 'still open'}</p>
        </div>
      ),
    },
    { key: 'float', header: 'Float', className: 'text-right hidden lg:table-cell', render: (r) => <Money minor={r.openingFloat} /> },
    { key: 'cash', header: 'Cash Sales', className: 'text-right', render: (r) => <Money minor={r.cashSales} /> },
    { key: 'payins', header: 'Pay-ins', className: 'text-right hidden xl:table-cell', render: (r) => (r.payins > 0 ? <Money minor={r.payins} /> : <span className="text-muted-foreground">—</span>) },
    { key: 'payouts', header: 'Pay-outs', className: 'text-right hidden xl:table-cell', render: (r) => (r.payouts > 0 ? <Money minor={r.payouts} /> : <span className="text-muted-foreground">—</span>) },
    { key: 'expected', header: 'Expected', className: 'text-right', render: (r) => (r.expectedCash === null ? <span className="text-muted-foreground">—</span> : <Money minor={r.expectedCash} />) },
    { key: 'counted', header: 'Counted', className: 'text-right hidden sm:table-cell', render: (r) => (r.countedCash === null ? <span className="text-muted-foreground">—</span> : <Money minor={r.countedCash} />) },
    { key: 'variance', header: 'Variance', className: 'text-right', render: (r) => <VarianceCell v={r.variance} /> },
    {
      key: 'other',
      header: 'Card / MoMo / Bank',
      className: 'text-right hidden xl:table-cell',
      render: (r) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          <Money minor={r.cardTotal} /> / <Money minor={r.momoTotal} /> / <Money minor={r.bankTotal} />
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => (r.status === 'OPEN' ? <Badge2 tone="sky">open</Badge2> : <Badge2 tone="green">closed</Badge2>) },
  ];

  return (
    <div>
      <PageHeader
        title="Registers & Cash-up"
        description="Every register shift with its cash-up reconciliation. Variances beyond GH₵ 50.00 are flagged for manager review."
      />

      <Tabs value={statusFilter} onValueChange={(v) => { setStatusFilter(v); list.setPage(1); }} className="mb-3">
        <TabsList>
          <TabsTrigger value="all">All sessions</TabsTrigger>
          <TabsTrigger value="OPEN">Open</TabsTrigger>
          <TabsTrigger value="CLOSED">Closed</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <p className="flex-1 text-sm text-muted-foreground self-center">
          Tap a session to review its full cash-up: expected vs counted cash, pay-ins/pay-outs and shift sales.
        </p>
        {orgWide && (
          <Select value={branchId} onValueChange={(v) => { setBranchId(v); list.setPage(1); }}>
            <SelectTrigger className="w-full sm:w-[190px] bg-background" aria-label="Filter by branch"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(r) => setSelectedId(r.id)}
        empty={<EmptyState title="No register sessions" description="Sessions appear here once a register is opened at the POS terminal." />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      <SessionDetailDialog sessionId={selectedId} onClose={() => setSelectedId(null)} />
    </div>
  );
}

// =====================================================================
// Session detail dialog
// =====================================================================

function SessionDetailDialog({ sessionId, onClose }: { sessionId: string | null; onClose: () => void }) {
  // State is keyed to the requested sessionId so a new selection never shows
  // the previous session's data while loading (no synchronous resets needed).
  const [state, setState] = useState<{ forId: string; data: SessionDetail | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    let cancel = false;
    apiGet<SessionDetail>(`/api/registers/session-details${qs({ sessionId })}`)
      .then((d) => { if (!cancel) setState({ forId: sessionId, data: d, error: null }); })
      .catch((err) => { if (!cancel) setState({ forId: sessionId, data: null, error: errorMessage(err) }); });
    return () => { cancel = true; };
  }, [sessionId]);

  const current = state && state.forId === sessionId ? state : null;
  const detail = current?.data ?? null;
  const error = current?.error ?? null;
  const loading = !!sessionId && !current;

  const tone = detail ? varianceTone(detail.variance) : 'ok';

  return (
    <FormDialog
      open={!!sessionId}
      onOpenChange={(o) => !o && onClose()}
      size="full"
      icon={<Wallet className="h-5 w-5" />}
      title="Register Session"
      description={detail ? `${detail.register} · ${detail.branch}` : undefined}
      footer={<button className="text-sm text-muted-foreground hover:underline" onClick={onClose}>Close</button>}
    >
      {loading && !detail ? (
        <Loading rows={5} />
      ) : error ? (
        <p className="text-sm text-rose-600 py-6 text-center">{error}</p>
      ) : detail ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
            <div><p className="text-xs text-muted-foreground">Cashier</p><p className="font-medium">{detail.cashier}</p></div>
            <div><p className="text-xs text-muted-foreground">Status</p>{detail.status === 'OPEN' ? <Badge2 tone="sky">open</Badge2> : <Badge2 tone="green">closed</Badge2>}</div>
            <div><p className="text-xs text-muted-foreground">Opened</p><p className="font-medium">{formatDate(detail.openedAt)}</p></div>
            <div><p className="text-xs text-muted-foreground">Closed</p><p className="font-medium">{detail.closedAt ? formatDate(detail.closedAt) : '—'}</p></div>
            <div><p className="text-xs text-muted-foreground">Closed by</p><p className="font-medium">{detail.closedBy ?? '—'}</p></div>
            <div><p className="text-xs text-muted-foreground">Sales on shift</p><p className="font-medium">{detail.salesCount} · <Money minor={detail.salesTotal} /></p></div>
            <div><p className="text-xs text-muted-foreground">First sale</p><p className="font-medium">{detail.firstSale ? `${detail.firstSale.code} (${formatDate(detail.firstSale.at)})` : '—'}</p></div>
            <div className="col-span-2"><p className="text-xs text-muted-foreground">Last sale</p><p className="font-medium">{detail.lastSale ? `${detail.lastSale.code} (${formatDate(detail.lastSale.at)})` : '—'}</p></div>
          </div>

          {detail.variance !== null && tone !== 'ok' && (
            <div className={`rounded-md border px-3 py-2 text-sm flex items-start gap-2 ${tone === 'rose' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
              <p>
                <span className="font-medium">Manager review:</span> cash variance of <Money minor={detail.variance} /> exceeds the
                GH₵ 50.00 tolerance. Confirm the cash-up with the cashier before sign-off.
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Opening float', value: detail.openingFloat },
              { label: 'Cash sales', value: detail.cashSales },
              { label: 'Pay-ins', value: detail.payins },
              { label: 'Pay-outs', value: detail.payouts },
              { label: 'Expected cash', value: detail.expectedCash ?? 0 },
              { label: 'Counted cash', value: detail.countedCash ?? 0 },
              { label: 'Card total', value: detail.cardTotal },
              { label: 'MoMo total', value: detail.momoTotal },
              { label: 'Bank total', value: detail.bankTotal },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border bg-muted/30 p-2.5">
                <p className="text-[11px] text-muted-foreground uppercase tracking-wide">{s.label}</p>
                <p className="font-semibold mt-0.5 tabular-nums"><Money minor={s.value} /></p>
              </div>
            ))}
            <div className={`rounded-lg border p-2.5 ${tone === 'rose' ? 'border-rose-200 bg-rose-50' : tone === 'amber' ? 'border-amber-200 bg-amber-50' : 'bg-muted/30'}`}>
              <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Variance</p>
              <p className="font-semibold mt-0.5 tabular-nums">{detail.variance === null ? '—' : <Money minor={detail.variance} />}</p>
            </div>
          </div>

          {detail.note && (
            <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
              <p className="text-xs text-muted-foreground mb-0.5">Closing note</p>
              {detail.note}
            </div>
          )}

          <div>
            <p className="text-sm font-medium mb-2">Cash movements ({detail.cashMovements.length})</p>
            {detail.cashMovements.length === 0 ? (
              <p className="text-sm text-muted-foreground py-3 text-center border border-dashed rounded-lg">No pay-ins or pay-outs during this shift.</p>
            ) : (
              <div className="border rounded-lg overflow-auto max-h-56">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 sticky top-0">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Time</th>
                      <th className="text-left font-medium px-3 py-2">Type</th>
                      <th className="text-right font-medium px-3 py-2">Amount</th>
                      <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Reason</th>
                      <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.cashMovements.map((m) => (
                      <tr key={m.id} className="border-t">
                        <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{formatDate(m.createdAt)}</td>
                        <td className="px-3 py-2">{m.type === 'PAYIN' ? <Badge2 tone="green">pay-in</Badge2> : <Badge2 tone="amber">pay-out</Badge2>}</td>
                        <td className="px-3 py-2 text-right tabular-nums"><Money minor={m.amount} /></td>
                        <td className="px-3 py-2 hidden sm:table-cell">{m.reason ?? '—'}</td>
                        <td className="px-3 py-2 hidden sm:table-cell text-muted-foreground">{m.createdBy ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground py-6 text-center">Session not found.</p>
      )}
    </FormDialog>
  );
}
