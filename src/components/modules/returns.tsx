'use client';
// Repent Enterprise — Returns & Exchanges module: refund register, return
// detail with printable refund receipts, and a "find sale for return" flow
// that opens the shared sale detail / return dialog.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import { apiGet, qs, errorMessage } from '@/lib/api-client';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import { printReceipt } from '@/lib/print-receipt';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Badge2, SearchInput, FormDialog, Field, Money,
  formatDate, formatQty, EmptyState, useList, type Column,
} from '../app/shared';
import { SaleDetailDialog } from './sales';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Undo2, Search, Printer, ShieldAlert, CalendarRange, Loader2 } from 'lucide-react';

type ReturnRow = {
  id: string;
  code: string;
  saleCode: string;
  createdAt: string;
  refundTotal: number;
  refundMethod: string;
  reason: string;
  status: string;
  userName: string | null;
  approverName: string | null;
  restockQty: number;
  lineCount: number;
  lines: { id: string; productName: string; sku: string; qty: number; unitPrice: number; lineTotal: number; restock: boolean; condition: string }[];
};

type SaleSearchRow = {
  id: string;
  code: string;
  createdAt: string;
  branchName: string;
  customerName: string | null;
  status: string;
  total: number;
  paymentSummary: string;
};

const REFUND_METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash from till',
  CREDIT_NOTE: 'Credit note (customer account)',
  ORIGINAL_METHOD: 'Original payment method',
};

const CONDITION_TONES: Record<string, 'green' | 'rose' | 'amber'> = {
  GOOD: 'green',
  DAMAGED: 'rose',
  EXPIRED: 'amber',
};

// ============================== Return detail dialog ========================

function ReturnDetailDialog({ row, open, onOpenChange }: { row: ReturnRow | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { org } = useApp();
  if (!row) return null;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Return ${row.code}`}
      description={`Refund against receipt ${row.saleCode} · ${formatDate(row.createdAt)}`}
      size="receipt"
      icon={<Undo2 className="h-5 w-5" />}
      footer={
        <>
          <Button variant="outline" onClick={printReceipt}><Printer className="h-4 w-4" /> Print</Button>
          <Button onClick={() => onOpenChange(false)}>Close</Button>
        </>
      }
    >
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #receipt-print, #receipt-print * { visibility: visible; }
          #receipt-print { position: absolute; left: 0; top: 0; width: 100%; max-height: none; overflow: visible; border: none; box-shadow: none; margin: 0; }
          @page { margin: 8mm; }
        }
      `}</style>
      <div id="receipt-print" className="receipt-print rounded-lg border bg-white p-4 text-sm" style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
        <div className="text-center">
          <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="mx-auto mb-1.5 h-12 w-auto" />
          <p className="text-sm font-bold uppercase tracking-wide">{org?.name ?? 'Repent Enterprise'}</p>
          <p className="text-xs">REFUND RECEIPT</p>
        </div>
        <Separator className="my-3" />
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <p className="font-semibold">Refund: {row.code}</p>
          <p className="text-right">Date: {formatDate(row.createdAt)}</p>
          <p>Original receipt: <span className="font-medium">{row.saleCode}</span></p>
          <p className="text-right">By: {row.userName ?? '—'}{row.approverName ? ` (approved by ${row.approverName})` : ''}</p>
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
            {row.lines.map((l) => (
              <tr key={l.id} className="border-b last:border-0">
                <td className="py-1.5 font-medium">{l.productName}</td>
                <td className="py-1.5 text-center tabular-nums">{formatQty(l.qty)}</td>
                <td className="py-1.5">{l.condition.toLowerCase()}{l.restock ? ' · restocked' : ''}</td>
                <td className="py-1.5 text-right tabular-nums"><Money minor={l.lineTotal} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <Separator className="my-3" />
        <div className="space-y-1 text-xs">
          <div className="flex justify-between font-semibold text-sm">
            <span>Total refunded</span>
            <span className="tabular-nums"><Money minor={row.refundTotal} /></span>
          </div>
          <div className="flex justify-between"><span>Method</span><span>{REFUND_METHOD_LABELS[row.refundMethod] ?? row.refundMethod}</span></div>
          <div className="flex justify-between"><span>Units restocked</span><span className="tabular-nums">{formatQty(row.restockQty)}</span></div>
        </div>
        <Separator className="my-3" />
        <p className="text-xs text-muted-foreground">Reason: {row.reason}</p>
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

// ============================== Find sale for return ========================

function FindSaleCard({ onOpenSale }: { onOpenSale: (saleId: string) => void }) {
  const { user } = useApp();
  const { toast } = useToast();
  const canRefund = can(user, 'sales.refund');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<SaleSearchRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    let cancel = false;
    const query = q.trim();
    const t = setTimeout(() => {
      if (query.length < 2) {
        setRows([]);
        setSearched(false);
        setLoading(false);
        return;
      }
      setLoading(true);
      apiGet<{ items: SaleSearchRow[] }>(`/api/sales${qs({ q: query, pageSize: 8 })}`)
        .then((d) => { if (!cancel) { setRows(d.items ?? []); setSearched(true); } })
        .catch((err) => { if (!cancel) toast({ title: 'Search failed', description: errorMessage(err), variant: 'destructive' }); })
        .finally(() => { if (!cancel) setLoading(false); });
    }, 300);
    return () => { cancel = true; clearTimeout(t); };
  }, [q, toast]);

  return (
    <Card className="mb-4">
      <CardContent className="p-4">
        <div className="flex items-center gap-2 mb-1">
          <Undo2 className="h-4 w-4" />
          <h2 className="text-sm font-semibold">Find a sale to return</h2>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Search by receipt code (e.g. RCP-000001) or customer name, then open the receipt to process a return.
        </p>
        {!canRefund && (
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 p-3 text-sm">
            <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
            <span>You can view receipts and returns, but processing refunds requires the <strong>sales.refund</strong> permission. Ask a manager if a customer needs a refund.</span>
          </div>
        )}
        <div className="max-w-md">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8 bg-background" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Receipt code or customer name…" aria-label="Find a sale for return" />
            {loading && <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
        </div>
        {rows.length > 0 && (
          <ul className="mt-3 divide-y rounded-lg border max-h-64 overflow-y-auto" style={{ scrollbarWidth: 'thin' }}>
            {rows.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="w-full text-left px-3 py-2.5 hover:bg-muted/40 flex flex-wrap items-center justify-between gap-2"
                  onClick={() => onOpenSale(r.id)}
                >
                  <span>
                    <span className="font-semibold">{r.code}</span>
                    <span className="text-xs text-muted-foreground ml-2">{formatDate(r.createdAt)} · {r.branchName}{r.customerName ? ` · ${r.customerName}` : ''}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge2 tone="sky">{r.paymentSummary}</Badge2>
                    <Badge2 tone={r.status === 'COMPLETED' ? 'green' : r.status === 'PARTIALLY_RETURNED' ? 'amber' : 'slate'}>{r.status.replaceAll('_', ' ').toLowerCase()}</Badge2>
                    <span className="font-semibold tabular-nums"><Money minor={r.total} /></span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {searched && !loading && rows.length === 0 && (
          <p className="mt-3 text-sm text-muted-foreground">No receipts match “{q.trim()}”. Check the code and try again.</p>
        )}
      </CardContent>
    </Card>
  );
}

// ============================== Returns module ==============================

export default function ReturnsModule() {
  const { user, branches } = useApp();
  const multiBranch = !user?.branchId && branches.length > 1;
  const [search, setSearch] = useState('');
  const [branchId, setBranchId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [detail, setDetail] = useState<ReturnRow | null>(null);
  const [saleId, setSaleId] = useState<string | null>(null);

  const list = useList<ReturnRow>('/api/returns', {
    branchId: branchId || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  // Debounced search
  useEffect(() => {
    const t = setTimeout(() => { list.setQ(search.trim()); list.setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const setFilter = (fn: () => void) => { fn(); list.setPage(1); };

  const columns: Column<ReturnRow>[] = [
    {
      key: 'code', header: 'Return',
      render: (r) => (
        <div>
          <p className="font-semibold">{r.code}</p>
          <p className="text-xs text-muted-foreground">on {r.saleCode}</p>
        </div>
      ),
    },
    { key: 'createdAt', header: 'Date', render: (r) => <span className="text-sm whitespace-nowrap">{formatDate(r.createdAt)}</span> },
    { key: 'refundTotal', header: 'Refund', className: 'text-right', render: (r) => <span className="font-semibold tabular-nums"><Money minor={r.refundTotal} /></span> },
    { key: 'refundMethod', header: 'Method', className: 'hidden sm:table-cell', render: (r) => <Badge2 tone="sky">{REFUND_METHOD_LABELS[r.refundMethod] ?? r.refundMethod}</Badge2> },
    {
      key: 'reason', header: 'Reason', className: 'hidden lg:table-cell max-w-[240px]',
      render: (r) => <span className="text-sm text-muted-foreground block truncate" title={r.reason}>{r.reason}</span>,
    },
    {
      key: 'user', header: 'By', className: 'hidden md:table-cell',
      render: (r) => (
        <span className="text-sm">
          {r.userName ?? '—'}
          {r.approverName && <span className="block text-xs text-muted-foreground">approved by {r.approverName}</span>}
        </span>
      ),
    },
    {
      key: 'restockQty', header: 'Restocked', className: 'text-center',
      render: (r) => r.restockQty > 0 ? <span className="tabular-nums text-sm">{formatQty(r.restockQty)} unit{r.restockQty === 1 ? '' : 's'}</span> : <span className="text-xs text-muted-foreground">none</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Returns & Exchanges"
        description="Refund register with stock restock, damaged-goods handling and printable refund receipts."
        actions={<Badge2 tone="slate"><Undo2 className="h-3.5 w-3.5 mr-1" />{list.total} return{list.total === 1 ? '' : 's'}</Badge2>}
      />

      <FindSaleCard onOpenSale={(id) => setSaleId(id)} />

      <Card className="mb-4">
        <CardContent className="p-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div className="xl:col-span-2">
            <Label htmlFor="return-search">Search</Label>
            <div className="mt-1.5">
              <SearchInput value={search} onChange={setSearch} placeholder="Return code or receipt code…" />
            </div>
          </div>
          {multiBranch && (
            <div>
              <Label htmlFor="return-branch">Branch</Label>
              <Select value={branchId || 'ALL'} onValueChange={(v) => setFilter(() => setBranchId(v === 'ALL' ? '' : v))}>
                <SelectTrigger id="return-branch" className="mt-1.5 bg-background w-full" aria-label="Branch filter"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All branches</SelectItem>
                  {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label htmlFor="return-dates"><CalendarRange className="inline h-3.5 w-3.5 mr-1" />Date range</Label>
            <div className="mt-1.5 flex flex-col sm:flex-row sm:items-center gap-2">
              <Input id="return-dates" type="date" className="bg-background" value={dateFrom} max={dateTo || undefined}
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
        onRowClick={(r) => setDetail(r)}
        empty={<EmptyState title="No returns yet" description="Processed refunds and exchanges will be listed here. Use the search above to find a sale and start a return." />}
      />

      <ReturnDetailDialog row={detail} open={!!detail} onOpenChange={(o) => { if (!o) setDetail(null); }} />
      <SaleDetailDialog
        saleId={saleId}
        open={!!saleId}
        onOpenChange={(o) => { if (!o) setSaleId(null); }}
        onChanged={list.refresh}
      />
    </div>
  );
}
