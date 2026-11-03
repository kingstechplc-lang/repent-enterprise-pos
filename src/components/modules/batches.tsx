'use client';
// Repent Enterprise — Batches & Expiry module: batch-level stock with expiry
// tracking, quarantine/release, and batch write-offs.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, qs, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Badge2, SearchInput, FormDialog, Field, StatCard, PaginationBar,
  formatDate, formatQty, EmptyState, type Column,
} from '../app/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Layers, CalendarClock, AlertTriangle, ShieldAlert, PackageX, RefreshCw } from 'lucide-react';

type BatchRow = {
  id: string;
  batchNumber: string;
  expiryDate: string | null;
  receivedAt: string;
  qtyRemaining: number;
  status: string;
  costPrice: number | null;
  product: { id: string; name: string; sku: string; unit: string; costPrice: number };
  location: { id: string; name: string; code: string; branchName: string | null; warehouseName: string | null };
};
type BatchSummary = { active: number; expiringSoon: number; expired: number; quarantined: number };
type BatchesData = { items: BatchRow[]; total: number; summary: BatchSummary };

const DAY_MS = 86400000;

function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  return Math.floor((new Date(iso).getTime() - Date.now()) / DAY_MS);
}

function statusBadge(status: string) {
  switch (status) {
    case 'ACTIVE': return <Badge2 tone="green">active</Badge2>;
    case 'QUARANTINED': return <Badge2 tone="amber">quarantined</Badge2>;
    case 'EXPIRED': return <Badge2 tone="rose">expired</Badge2>;
    case 'WRITE_OFF': return <Badge2 tone="slate">written off</Badge2>;
    default: return <Badge2 tone="slate">{status.toLowerCase()}</Badge2>;
  }
}

export default function BatchesModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'batches.manage');
  const canAdjust = can(user, 'inventory.adjust');

  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [tab, setTab] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<BatchesData>({ items: [], total: 0, summary: { active: 0, expiringSoon: 0, expired: 0, quarantined: 0 } });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => { setDebouncedQ(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<BatchesData>(`/api/batches${qs({
        q: debouncedQ || undefined,
        page,
        pageSize,
        ...(tab === 'soon' ? { expiring: 'soon' } : {}),
        ...(tab === 'expired' ? { expired: 'true' } : {}),
        ...(tab === 'quarantined' ? { status: 'QUARANTINED' } : {}),
      })}`);
      setData(res);
    } catch (err) {
      toast({ title: 'Could not load batches', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, tab, page, pageSize, toast]);

  useEffect(() => { load(); }, [load]);

  // ---- Quarantine / release dialog ----
  const [statusTarget, setStatusTarget] = useState<{ row: BatchRow; next: 'QUARANTINED' | 'ACTIVE' } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [busy, setBusy] = useState(false);

  const openStatus = (row: BatchRow, next: 'QUARANTINED' | 'ACTIVE') => {
    setStatusTarget({ row, next });
    setStatusReason('');
  };

  const submitStatus = async () => {
    if (!statusTarget) return;
    if (statusReason.trim().length < 5) {
      toast({ title: 'Reason required', description: 'Provide a reason of at least 5 characters for the audit trail.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const res = await apiPatch<{ batchNumber: string; status: string }>(`/api/batches/${statusTarget.row.id}`, {
        status: statusTarget.next,
        reason: statusReason.trim(),
      });
      toast({
        title: statusTarget.next === 'QUARANTINED' ? `Batch ${res.batchNumber} quarantined` : `Batch ${res.batchNumber} released`,
        description: statusReason.trim(),
      });
      setStatusTarget(null);
      await load();
    } catch (err) {
      toast({ title: 'Status change failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  // ---- Batch write-off dialog (batch prefilled) ----
  const [writeTarget, setWriteTarget] = useState<BatchRow | null>(null);
  const [woQty, setWoQty] = useState('');
  const [woReason, setWoReason] = useState('');
  const [woDamaged, setWoDamaged] = useState(false);

  const openWriteOff = (row: BatchRow) => {
    setWriteTarget(row);
    setWoQty(String(row.qtyRemaining));
    setWoReason('');
    setWoDamaged(false);
  };

  const submitWriteOff = async () => {
    if (!writeTarget) return;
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
        {
          productId: writeTarget.product.id,
          locationId: writeTarget.location.id,
          batchId: writeTarget.id,
          quantity: qty,
          reason: woReason.trim(),
          damaged: woDamaged,
        },
      );
      toast({
        title: `${woDamaged ? 'Damage' : 'Write-off'} recorded — ${res.code}`,
        description: `${res.quantity} × ${writeTarget.product.name} from batch ${writeTarget.batchNumber} · cost ${(res.cost / 100).toFixed(2)}${res.journalPosted ? ' · journal posted' : ''}`,
      });
      setWriteTarget(null);
      await load();
    } catch (err) {
      toast({ title: 'Write-off failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  // ---- Columns ----
  const columns: Column<BatchRow>[] = [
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
      key: 'batch', header: 'Batch',
      render: (r) => <span className="font-mono text-xs whitespace-nowrap">{r.batchNumber}</span>,
    },
    {
      key: 'location', header: 'Location', className: 'hidden md:table-cell',
      render: (r) => (
        <div>
          <p>{r.location.name}</p>
          <p className="text-xs text-muted-foreground">{r.location.branchName ?? r.location.warehouseName ?? r.location.code}</p>
        </div>
      ),
    },
    { key: 'received', header: 'Received', className: 'hidden lg:table-cell', render: (r) => <span className="text-muted-foreground whitespace-nowrap">{formatDate(r.receivedAt, false)}</span> },
    {
      key: 'expiry', header: 'Expiry',
      render: (r) => {
        if (!r.expiryDate) return <span className="text-muted-foreground">No expiry</span>;
        const days = daysUntil(r.expiryDate);
        const cls = days !== null && days < 0 ? 'text-rose-600 font-medium' : days !== null && days <= 30 ? 'text-amber-600 font-medium' : '';
        return (
          <span className={`whitespace-nowrap ${cls}`}>
            {formatDate(r.expiryDate, false)}
            {days !== null && days < 0 && <span className="text-xs"> · expired {Math.abs(days)}d ago</span>}
            {days !== null && days >= 0 && days <= 30 && <span className="text-xs"> · {days}d left</span>}
          </span>
        );
      },
    },
    {
      key: 'qty', header: 'Qty remaining', className: 'text-right',
      render: (r) => <span className="font-medium tabular-nums">{formatQty(r.qtyRemaining)}</span>,
    },
    { key: 'status', header: 'Status', render: (r) => statusBadge(r.status) },
    ...(canManage || canAdjust
      ? [{
          key: 'actions', header: 'Actions', className: 'text-right',
          render: (r: BatchRow) => (
            <div className="flex justify-end gap-1.5 flex-wrap">
              {canManage && r.status === 'ACTIVE' && (
                <Button size="sm" variant="outline" className="text-amber-700 border-amber-200 hover:bg-amber-50" onClick={() => openStatus(r, 'QUARANTINED')}>
                  <ShieldAlert className="h-3.5 w-3.5 mr-1" /> Quarantine
                </Button>
              )}
              {canManage && r.status === 'QUARANTINED' && (
                <Button size="sm" variant="outline" className="text-emerald-700 border-emerald-200 hover:bg-emerald-50" onClick={() => openStatus(r, 'ACTIVE')}>
                  Release
                </Button>
              )}
              {canAdjust && (
                <Button size="sm" variant="outline" className="text-rose-600 hover:text-rose-700 border-rose-200 hover:bg-rose-50" onClick={() => openWriteOff(r)}>
                  <PackageX className="h-3.5 w-3.5 mr-1" /> Write off
                </Button>
              )}
            </div>
          ),
        }]
      : []),
  ];

  const totalPages = Math.max(1, Math.ceil(data.total / pageSize));
  const { summary } = data;

  const summaryCards: { key: string; title: string; value: number; icon: React.ReactNode; tone: 'slate' | 'green' | 'gold' | 'rose' }[] = [
    { key: 'all', title: 'Active batches', value: summary.active, icon: <Layers className="h-5 w-5" />, tone: 'green' },
    { key: 'soon', title: 'Expiring ≤ 30 days', value: summary.expiringSoon, icon: <CalendarClock className="h-5 w-5" />, tone: 'gold' },
    { key: 'expired', title: 'Expired', value: summary.expired, icon: <AlertTriangle className="h-5 w-5" />, tone: 'rose' },
    { key: 'quarantined', title: 'Quarantined', value: summary.quarantined, icon: <ShieldAlert className="h-5 w-5" />, tone: 'slate' },
  ];

  return (
    <div>
      <PageHeader
        title="Batches & Expiry"
        description="Batch-level stock with first-expiry-first-out control. Expired batches are blocked from sale and should be written off."
        actions={
          <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
            <RefreshCw className="h-4 w-4 mr-1.5" /> Refresh
          </Button>
        }
      />

      {/* Summary cards — click to switch filter tab */}
      <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {summaryCards.map((c) => (
          <button key={c.key} className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-xl" onClick={() => { setTab(c.key); setPage(1); }} aria-label={`Show ${c.title.toLowerCase()}`}>
            <StatCard title={c.title} value={formatQty(c.value)} icon={c.icon} tone={c.tone} />
          </button>
        ))}
      </div>

      <Tabs value={tab} onValueChange={(v) => { setTab(v); setPage(1); }}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="soon">Expiring soon</TabsTrigger>
            <TabsTrigger value="expired">Expired</TabsTrigger>
            <TabsTrigger value="quarantined">Quarantined</TabsTrigger>
          </TabsList>
          <div className="sm:w-72">
            <SearchInput value={q} onChange={setQ} placeholder="Search product, SKU or batch no…" />
          </div>
        </div>

        {(['all', 'soon', 'expired', 'quarantined'] as const).map((t) => (
          <TabsContent key={t} value={t} className="mt-0">
            {tab === t && (
              <>
                <DataTable
                  columns={columns}
                  rows={data.items} disablePagination
                  loading={loading}
                  empty={
                    <EmptyState
                      title={
                        t === 'soon' ? 'No batches expiring soon'
                          : t === 'expired' ? 'No expired batches'
                            : t === 'quarantined' ? 'No quarantined batches'
                              : 'No batches yet'
                      }
                      description={
                        t === 'all'
                          ? 'Batches appear here when batch-tracked stock is received.'
                          : 'Nothing matches this filter right now.'
                      }
                    />
                  }
                />
                <PaginationBar page={page} totalPages={totalPages} onPage={setPage} total={data.total} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
              </>
            )}
          </TabsContent>
        ))}
      </Tabs>

      {/* Quarantine / release dialog */}
      <FormDialog
        open={!!statusTarget}
        onOpenChange={(o) => { if (!busy && !o) setStatusTarget(null); }}
        title={statusTarget?.next === 'QUARANTINED' ? 'Quarantine batch' : 'Release batch'}
        description={statusTarget ? `${statusTarget.row.product.name} — batch ${statusTarget.row.batchNumber} (${formatQty(statusTarget.row.qtyRemaining)} remaining) at ${statusTarget.row.location.name}` : ''}
      >
        <div className="space-y-4">
          {statusTarget?.next === 'QUARANTINED' && (
            <p className="text-sm text-muted-foreground rounded-lg border border-amber-200 bg-amber-50 p-3">
              Quarantined stock cannot be sold or allocated to orders. Release it once it has been checked.
            </p>
          )}
          <Field label="Reason" required hint="Minimum 5 characters — recorded in the audit trail.">
            <Textarea
              rows={3}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder={statusTarget?.next === 'QUARANTINED' ? 'e.g. Customer complained about the seal on this batch' : 'e.g. Supplier confirmed the batch is fine after inspection'}
            />
          </Field>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setStatusTarget(null)} disabled={busy}>Cancel</Button>
          <Button
            onClick={submitStatus}
            disabled={busy}
            className={statusTarget?.next === 'QUARANTINED' ? 'bg-amber-600 hover:bg-amber-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700'}
          >
            {busy ? 'Saving…' : statusTarget?.next === 'QUARANTINED' ? 'Quarantine batch' : 'Release batch'}
          </Button>
        </div>
      </FormDialog>

      {/* Batch write-off dialog */}
      <FormDialog
        open={!!writeTarget}
        onOpenChange={(o) => { if (!busy && !o) setWriteTarget(null); }}
        title="Write off batch stock"
        description={writeTarget ? `${writeTarget.product.name} — batch ${writeTarget.batchNumber} at ${writeTarget.location.name}` : ''}
      >
        <div className="space-y-4">
          <Field label="Quantity" required hint={writeTarget ? `Batch remaining: ${formatQty(writeTarget.qtyRemaining)}` : undefined}>
            <Input inputMode="numeric" type="number" min="1" step="1" value={woQty} onChange={(e) => setWoQty(e.target.value)} />
          </Field>
          <Field label="Reason" required hint="Minimum 5 characters — recorded in the audit trail and the general journal.">
            <Textarea rows={3} value={woReason} onChange={(e) => setWoReason(e.target.value)} placeholder="e.g. Batch expired — removing from saleable stock" />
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
          <Button variant="outline" onClick={() => setWriteTarget(null)} disabled={busy}>Cancel</Button>
          <Button onClick={submitWriteOff} disabled={busy} className="bg-rose-600 hover:bg-rose-700 text-white">
            {busy ? 'Recording…' : 'Record write-off'}
          </Button>
        </div>
      </FormDialog>
    </div>
  );
}
