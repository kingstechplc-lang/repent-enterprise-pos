'use client';
// Repent Enterprise — audit log viewer: the append-only trail of every
// security-relevant action, with filters and expandable metadata.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, errorMessage, qs } from '@/lib/api-client';
import { PageHeader, Loading, EmptyState, formatDate, Badge2, PaginationBar, SearchInput } from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { ScrollText, ChevronDown, ChevronRight, CheckCircle2, XCircle } from 'lucide-react';

type AuditRow = {
  id: string; action: string; entityType: string | null; entityId: string | null;
  outcome: string; reason: string | null; meta: unknown;
  createdAt: string;
  userName: string | null; userEmail: string | null;
  branchId: string | null; branchName: string | null;
};

export default function AuditModule() {
  const [items, setItems] = useState<AuditRow[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('ALL');
  const [outcome, setOutcome] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async (p = 1) => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: AuditRow[]; total: number; actions: string[] }>(`/api/audit${qs({
        page: p, pageSize,
        ...(search ? { q: search } : {}),
        ...(action !== 'ALL' ? { action } : {}),
        ...(outcome !== 'ALL' ? { outcome } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
      })}`);
      setItems(d.items ?? []);
      setTotal(d.total ?? 0);
      if (d.actions) setActions(d.actions);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [search, action, outcome, dateFrom, dateTo, pageSize]);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(q); setPage(1); }, 300);
    return () => { clearTimeout(t); };
  }, [q]);

  useEffect(() => { void load(page); }, [load, page]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <PageHeader
        title="Audit Logs"
        description="Append-only record of who did what, where, and when."
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 mb-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search action, entity, reason…" />
        <Select value={action} onValueChange={(v) => { setAction(v); setPage(1); }}>
          <SelectTrigger className="bg-background" aria-label="Action filter"><SelectValue /></SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="ALL">All actions</SelectItem>
            {actions.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={outcome} onValueChange={(v) => { setOutcome(v); setPage(1); }}>
          <SelectTrigger className="bg-background" aria-label="Outcome filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All outcomes</SelectItem>
            <SelectItem value="SUCCESS">Success only</SelectItem>
            <SelectItem value="FAILURE">Failures only</SelectItem>
          </SelectContent>
        </Select>
        <Input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} aria-label="From date" className="bg-background" />
        <Input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} aria-label="To date" className="bg-background" />
      </div>

      {loading ? (
        <Loading rows={8} />
      ) : items.length === 0 ? (
        <EmptyState title="No audit entries match" description="Adjust the filters or widen the date range." />
      ) : (
        <div className="space-y-2">
          {items.map((r) => {
            const isOpen = expanded === r.id;
            const hasMeta = r.meta !== null && r.meta !== undefined;
            return (
              <Card key={r.id}>
                <CardContent className="p-3 sm:p-4">
                  <button
                    className="w-full text-left flex items-start gap-3"
                    onClick={() => setExpanded(isOpen ? null : r.id)}
                    aria-expanded={isOpen}
                  >
                    {r.outcome === 'FAILURE'
                      ? <XCircle className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" />
                      : <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-medium">{r.action}</span>
                        {r.entityType && <Badge2 tone="slate">{r.entityType}</Badge2>}
                        {r.outcome === 'FAILURE' && <Badge2 tone="rose">failure</Badge2>}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {r.userName ?? 'system'}{r.branchName ? ` · ${r.branchName}` : ''} · {formatDate(r.createdAt)}
                        {r.reason ? ` · reason: ${r.reason}` : ''}
                      </p>
                    </div>
                    <div className="text-muted-foreground mt-0.5">
                      {hasMeta ? (isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />) : null}
                    </div>
                  </button>
                  {isOpen && hasMeta && (
                    <pre className="mt-3 max-h-64 overflow-auto rounded-lg bg-navy-950 text-navy-50 text-xs p-3" style={{ scrollbarWidth: 'thin' }}>
                      {JSON.stringify(r.meta, null, 2)}
                    </pre>
                  )}
                </CardContent>
              </Card>
            );
          })}
          <PaginationBar page={page} totalPages={totalPages} onPage={setPage} total={total} pageSize={pageSize} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </div>
      )}
    </div>
  );
}
