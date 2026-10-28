'use client';
// Repent Enterprise — reports & analytics hub: run any report over a date range
// and branch scope, view live results with totals, and export CSV (permission
// reports.export). All figures come from the server-side reports engine —
// nothing is fabricated client-side.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useMemo, useState } from 'react';
import { apiGet, qs, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import { PageHeader, Money, Loading, EmptyState, formatDate, Badge2 } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { BarChart3, Play, Download, CalendarRange } from 'lucide-react';

type Column = { key: string; label: string; kind: string; summarize?: boolean };
type ReportData = {
  type: string; title: string; columns: Column[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number | null> | null;
  meta: Record<string, any>;
};

const REPORTS: { key: string; label: string; dates: boolean; days?: number; description: string }[] = [
  { key: 'sales_summary', label: 'Sales Summary', dates: true, description: 'Daily transactions, gross sales, discounts, returns, net and tax.' },
  { key: 'sales_by_product', label: 'Sales by Product', dates: true, description: 'Top products by quantity and revenue in the period.' },
  { key: 'sales_by_category', label: 'Sales by Category', dates: true, description: 'Revenue split across the category tree.' },
  { key: 'sales_by_cashier', label: 'Sales by Cashier', dates: true, description: 'Transactions and revenue per staff member.' },
  { key: 'sales_by_payment', label: 'Payments Mix', dates: true, description: 'Totals per payment method with pending verification counts.' },
  { key: 'inventory_valuation', label: 'Inventory Valuation', dates: false, description: 'Stock on hand valued at cost, top 100 by value.' },
  { key: 'expiring', label: 'Expiring Stock', dates: false, days: 30, description: 'Batches expiring within N days, valued at cost.' },
  { key: 'slow_moving', label: 'Slow Moving', dates: false, days: 60, description: 'Products in stock with zero sales in N days.' },
  { key: 'customer_analytics', label: 'Customer Analytics', dates: true, description: 'Repeat and new customers, average spend, top customers.' },
];

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

function renderCell(col: Column, v: string | number | null): React.ReactNode {
  if (v === null || v === undefined || v === '') return <span className="text-muted-foreground">—</span>;
  switch (col.kind) {
    case 'money': return <Money minor={Number(v)} />;
    case 'qty': case 'int': return <span className="tabular-nums">{Number(v).toLocaleString('en-GH')}</span>;
    case 'pct': return <span>{(Number(v) / 100).toFixed(2)}%</span>;
    case 'date': return <span className="whitespace-nowrap">{String(v).slice(0, 10)}</span>;
    case 'datetime': return <span className="whitespace-nowrap text-muted-foreground">{formatDate(String(v))}</span>;
    default: return <span>{String(v)}</span>;
  }
}

export default function ReportsModule() {
  const { user, branches } = useApp();
  const { toast } = useToast();
  const canExport = can(user, 'reports.export');
  const multiBranch = !user?.branchId && branches.length > 1;

  const [report, setReport] = useState('sales_summary');
  const [from, setFrom] = useState(isoDaysAgo(30));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('all');
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const def = useMemo(() => REPORTS.find((r) => r.key === report)!, [report]);

  useEffect(() => { setPage(1); }, [report, from, to, branchId, days]);

  const run = async (p = 1) => {
    setLoading(true);
    setError(null);
    try {
      const d = await apiGet<ReportData>(`/api/reports${qs({
        type: report,
        ...(def.dates ? { from, to } : {}),
        ...(def.days ? { days } : {}),
        ...(branchId !== 'all' ? { branchId } : {}),
        page: p, pageSize: 50,
      })}`);
      setData(d);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  // Run automatically on first load and when report type changes.
  useEffect(() => { void run(1);   }, [report]);

  const exportUrl = () => {
    const params = new URLSearchParams({ report, format: 'csv' });
    if (def.dates) { params.set('from', from); params.set('to', to); }
    if (def.days) params.set('days', String(days));
    if (branchId !== 'all') params.set('branchId', branchId);
    return `/api/reports/export?${params.toString()}`;
  };

  const totalPages = data?.meta?.total ? Math.max(1, Math.ceil(data.meta.total / (data.meta.pageSize ?? 50))) : 1;
  const summary = data?.meta?.summary as Record<string, number> | undefined;

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        description="Live figures computed from your sales, inventory and customer records."
      />

      {/* Controls */}
      <Card className="mb-4">
        <CardContent className="p-4 space-y-3">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-1">
              <Label htmlFor="report-type" className="text-xs">Report</Label>
              <Select value={report} onValueChange={setReport}>
                <SelectTrigger id="report-type" className="bg-background mt-1.5"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {REPORTS.map((r) => <SelectItem key={r.key} value={r.key}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1.5">{def.description}</p>
            </div>

            {def.dates ? (
              <div>
                <Label className="text-xs flex items-center gap-1"><CalendarRange className="h-3.5 w-3.5" />Date range</Label>
                <div className="flex gap-2 mt-1.5">
                  <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="bg-background" />
                  <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="bg-background" />
                </div>
              </div>
            ) : def.days ? (
              <div>
                <Label htmlFor="days" className="text-xs">Window (days)</Label>
                <Input id="days" type="number" min={1} max={365} value={days}
                  onChange={(e) => setDays(Math.min(365, Math.max(1, parseInt(e.target.value, 10) || 1)))}
                  className="bg-background mt-1.5" />
                <p className="text-xs text-muted-foreground mt-1.5">Look-ahead (expiring) or look-back (slow moving) window.</p>
              </div>
            ) : <div className="hidden md:block" />}

            {multiBranch ? (
              <div>
                <Label htmlFor="branch-filter" className="text-xs">Branch</Label>
                <Select value={branchId} onValueChange={setBranchId}>
                  <SelectTrigger id="branch-filter" className="bg-background mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All branches</SelectItem>
                    {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ) : <div className="hidden md:block" />}

            <div className="flex items-end gap-2">
              <Button onClick={() => void run(1)} disabled={loading} className="flex-1">
                <Play className="h-4 w-4 mr-1" />{loading ? 'Running…' : 'Run report'}
              </Button>
              {canExport && (
                <Button variant="outline" asChild disabled={loading || !data || data.rows.length === 0}>
                  <a href={exportUrl()} download>
                    <Download className="h-4 w-4 mr-1" />CSV
                  </a>
                </Button>
              )}
            </div>
          </div>
          {!user?.branchId && !multiBranch && (
            <p className="text-xs text-muted-foreground">Reports cover all branches of your organization.</p>
          )}
          {user?.branchId && (
            <p className="text-xs text-muted-foreground">
              Reports are scoped to your branch ({branches.find((b) => b.id === user.branchId)?.name ?? 'branch'}).
            </p>
          )}
        </CardContent>
      </Card>

      {/* Customer analytics summary cards */}
      {report === 'customer_analytics' && summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Buying Customers</p><p className="text-xl font-semibold mt-1">{summary.customersWithPurchases ?? 0}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Repeat (2+ purchases)</p><p className="text-xl font-semibold mt-1">{summary.repeatCustomers ?? 0}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">New Customers</p><p className="text-xl font-semibold mt-1">{summary.newCustomers ?? 0}</p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Avg Spend / Customer</p><p className="text-xl font-semibold mt-1"><Money minor={summary.avgSpendPerCustomer ?? 0} /></p></CardContent></Card>
          <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Total Spend</p><p className="text-xl font-semibold mt-1"><Money minor={summary.totalSpend ?? 0} /></p></CardContent></Card>
        </div>
      )}

      {/* Results */}
      {loading && <Loading rows={8} />}
      {error && !loading && (
        <EmptyState title="Report failed" description={error} action={<Button onClick={() => void run(page)}>Try again</Button>} />
      )}
      {data && !loading && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <BarChart3 className="h-4 w-4" />{data.title}
              <Badge2 tone="slate">{data.rows.length} row{data.rows.length === 1 ? '' : 's'}</Badge2>
              {data.type === 'inventory_valuation' && typeof data.meta.grandTotalValue === 'number' && (
                <Badge2 tone="green">all {data.meta.grandTotalUnits?.toLocaleString?.('en-GH') ?? data.meta.grandTotalUnits} units · <Money minor={data.meta.grandTotalValue} /></Badge2>
              )}
            </h2>
            {data.meta?.total ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => { const p = page - 1; setPage(p); void run(p); }}>Previous</Button>
                <span>page {page} / {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => { const p = page + 1; setPage(p); void run(p); }}>Next</Button>
              </div>
            ) : null}
          </div>

          {data.rows.length === 0 ? (
            <EmptyState title="No data for this period" description="Try widening the date range or checking a different branch." />
          ) : (
            <div className="border rounded-lg overflow-auto max-h-[65vh]" style={{ scrollbarWidth: 'thin' }}>
              <table className="w-full text-sm">
                <thead className="bg-muted/60 sticky top-0 z-10">
                  <tr>
                    {data.columns.map((c) => (
                      <th key={c.key} className={`text-left font-medium px-3 py-2.5 whitespace-nowrap ${c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right' : ''}`}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, i) => (
                    <tr key={i} className="border-t hover:bg-muted/40">
                      {data.columns.map((c) => (
                        <td key={c.key} className={`px-3 py-2.5 ${c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right tabular-nums' : ''}`}>{renderCell(c, row[c.key])}</td>
                      ))}
                    </tr>
                  ))}
                  {data.totals && (
                    <tr className="border-t-2 border-slate-300 bg-muted/50 font-semibold">
                      {data.columns.map((c, idx) => (
                        <td key={c.key} className={`px-3 py-2.5 ${idx === 0 ? '' : c.kind === 'money' || c.kind === 'qty' || c.kind === 'int' ? 'text-right tabular-nums' : ''}`}>
                          {idx === 0 ? 'TOTAL' : data.totals && data.totals[c.key] !== undefined && data.totals[c.key] !== null
                            ? renderCell(c, data.totals[c.key])
                            : ''}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Figures in {`Ghana Cedi (GH₵)`}; money is stored in pesewas and computed server-side.
            {data.type === 'inventory_valuation' && ' Grand total covers every product; the table shows the top 100 by value.'}
          </p>
        </div>
      )}
    </div>
  );
}
