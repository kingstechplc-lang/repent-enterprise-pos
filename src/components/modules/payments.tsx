'use client';
// Repent Enterprise — registers & cash-up: register session history with
// reconciliation detail (expected vs counted cash, pay-ins/pay-outs, variance
// review). Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Badge2,
  PaginationBar, formatDate, Loading, EmptyState, type Column,
} from '../app/shared';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { AlertTriangle, Info, Receipt, Wallet } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type SessionRow = {
  id: string; status: string; register: string; branch: string; shop: string | null;
  cashierId: string; cashier: string;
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

/** Minimal data needed by the cash-up (close) dialog — supplied by both the
 * sessions list rows and the session detail payload. */
type CloseTarget = {
  id: string; register: string; branch: string; cashier: string;
  openingFloat: number; cashSales: number; cardTotal: number; momoTotal: number; bankTotal: number;
  payins: number; payouts: number; expectedCash: number | null;
};

function toCloseTarget(r: SessionRow | SessionDetail): CloseTarget {
  return {
    id: r.id, register: r.register, branch: r.branch, cashier: r.cashier,
    openingFloat: r.openingFloat, cashSales: r.cashSales,
    cardTotal: r.cardTotal, momoTotal: r.momoTotal, bankTotal: r.bankTotal,
    payins: r.payins, payouts: r.payouts, expectedCash: r.expectedCash,
  };
}

/** Mirrors the server rule exactly: the session's own cashier, super admins,
 * or holders of registers.reconcile may close an open session. */
function canCloseRegister(
  user: { id: string; isSuperAdmin: boolean; permissions: string[] } | null | undefined,
  r: { status: string; cashierId?: string | null },
): boolean {
  if (!user || r.status !== 'OPEN') return false;
  return user.isSuperAdmin || user.permissions.includes('registers.reconcile') || r.cashierId === user.id;
}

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
  const [closeTarget, setCloseTarget] = useState<CloseTarget | null>(null);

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
          <p className="text-xs text-muted-foreground">{r.shop ? `${r.branch} · ${r.shop}` : r.branch}</p>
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
    {
      key: 'actions',
      header: 'Action',
      className: 'text-right',
      render: (r) => canCloseRegister(user, r) ? (
        <Button
          variant="outline"
          className="h-8 whitespace-nowrap border-rose-300 text-rose-700 hover:bg-rose-50"
          onClick={(e) => { e.stopPropagation(); setCloseTarget(toCloseTarget(r)); }}
        >
          <Receipt className="h-3.5 w-3.5" aria-hidden />
          Cash-up
        </Button>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Registers & Cash-up"
        description="Every register shift with its cash-up reconciliation. Open shifts can be closed right here — use the Cash-up action."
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
          Tap a session to review its full cash-up. Cash-up closes an open shift: count the drawer, record it, done.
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

      <SessionDetailDialog
        sessionId={selectedId}
        onClose={() => setSelectedId(null)}
        onRequestCashUp={(t) => { setSelectedId(null); setCloseTarget(t); }}
      />
      <CloseSessionDialog
        target={closeTarget}
        onClose={() => setCloseTarget(null)}
        onClosed={() => list.refresh()}
      />
    </div>
  );
}

// =====================================================================
// Session detail dialog
// =====================================================================

function SessionDetailDialog({ sessionId, onClose, onRequestCashUp }: {
  sessionId: string | null; onClose: () => void; onRequestCashUp: (t: CloseTarget) => void;
}) {
  const { user } = useApp();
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
  const closable = detail ? canCloseRegister(user, detail) : false;

  return (
    <FormDialog
      open={!!sessionId}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      icon={<Wallet className="h-5 w-5" />}
      title="Register Session"
      description={detail ? `${detail.register} · ${detail.branch}` : undefined}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <button className="text-sm text-muted-foreground hover:underline" onClick={onClose}>Close</button>
          {closable && detail && (
            <Button
              className="bg-rose-600 text-white hover:bg-rose-700"
              onClick={() => onRequestCashUp(toCloseTarget(detail))}
            >
              <Receipt className="h-4 w-4" aria-hidden />
              Cash-up & close register
            </Button>
          )}
        </div>
      }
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
                  <thead className="thead-brand sticky top-0">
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

// =====================================================================
// Close (cash-up) dialog — count the drawer, record variance, close shift
// =====================================================================

function CloseSessionDialog({ target, onClose, onClosed }: {
  target: CloseTarget | null; onClose: () => void; onClosed: () => void;
}) {
  const { toast } = useToast();
  const [counted, setCounted] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Reset the form whenever a different session is targeted.
  const targetId = target?.id ?? null;
  useEffect(() => {
    if (targetId) { setCounted(0); setNote(''); setBusy(false); }
  }, [targetId]);

  if (!target) return null;

  const expected = target.expectedCash ?? 0;
  const variance = counted - expected;

  async function submit() {
    if (!target) return;
    setBusy(true);
    try {
      const res = await apiPost<{ expectedCash: number; countedCash: number; variance: number }>(
        '/api/registers/close',
        { sessionId: target.id, countedCash: counted, note: note.trim() || null },
      );
      toast({
        title: 'Register closed',
        description: `Expected ${(res.expectedCash / 100).toFixed(2)}, counted ${(res.countedCash / 100).toFixed(2)}, variance ${(res.variance / 100).toFixed(2)}.`,
      });
      onClosed();
      onClose();
    } catch (err) {
      toast({ title: 'Could not close register', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog
      open={!!target}
      onOpenChange={(o) => { if (!busy && !o) onClose(); }}
      size="md"
      tone="rose"
      icon={<Receipt className="h-5 w-5" />}
      title="Close register — cash-up"
      description={`${target.register} · ${target.branch} · ${target.cashier}`}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button className="bg-rose-600 text-white hover:bg-rose-700" disabled={busy} onClick={submit}>
            {busy ? 'Closing…' : 'Close register'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="text-sm space-y-1 rounded-lg border p-3 bg-muted/30">
          <div className="flex justify-between"><span>Opening float</span><span><Money minor={target.openingFloat} /></span></div>
          <div className="flex justify-between"><span>Cash sales</span><span><Money minor={target.cashSales} /></span></div>
          <div className="flex justify-between"><span>Pay-ins</span><span><Money minor={target.payins} /></span></div>
          <div className="flex justify-between"><span>Pay-outs</span><span>−<Money minor={target.payouts} /></span></div>
          <div className="flex justify-between font-semibold pt-1 border-t"><span>Expected cash in drawer</span><span><Money minor={expected} /></span></div>
          <div className="flex justify-between text-muted-foreground text-xs pt-1"><span>Card / MoMo / Bank (not drawer cash)</span><span><Money minor={target.cardTotal + target.momoTotal + target.bankTotal} /></span></div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="counted-cash" className="text-sm font-medium">Counted cash in drawer</label>
          <MoneyInput id="counted-cash" value={counted} onChange={setCounted} autoFocus />
          {counted > 0 && (
            <p className={`text-xs ${variance === 0 ? 'text-emerald-700' : 'text-amber-600'}`}>
              Variance: {variance === 0 ? 'none — drawer balances' : `${variance > 0 ? 'over' : 'short'} ${Math.abs(variance / 100).toFixed(2)}`}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="close-note" className="text-sm font-medium">Note (optional)</label>
          <Textarea id="close-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500}
            placeholder="e.g. explained difference, change handover to safe" />
        </div>

        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 flex items-start gap-2">
          <Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          <p>Closing stops selling on this register until it is opened again. Variances beyond GH₵ 50.00 are flagged for manager review.</p>
        </div>
      </div>
    </FormDialog>
  );
}
