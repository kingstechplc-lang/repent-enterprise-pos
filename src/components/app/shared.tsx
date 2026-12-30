'use client';
// Repent Enterprise — shared UI primitives for all modules.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMoney, parseMoney } from '@/lib/money';
import { STATUS_COLORS } from '@/lib/types';
import { apiGet, qs, errorMessage } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { cacheListSnapshot, loadListSnapshot } from './offline';
import { Search, Inbox, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ArrowRight } from 'lucide-react';

export { formatMoney };

export function Money({ minor, className }: { minor: number | null | undefined; className?: string }) {
  return <span className={className ?? 'tabular-nums'}>{formatMoney(minor)}</span>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return null;
  const cls = STATUS_COLORS[status] ?? 'bg-slate-100 text-slate-700';
  return <Badge variant="outline" className={`${cls} border-transparent font-medium`}>{status.replaceAll('_', ' ').toLowerCase()}</Badge>;
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center border border-dashed rounded-lg bg-muted/20">
      <Inbox className="h-10 w-10 text-muted-foreground/50 mb-3" />
      <p className="font-medium">{title}</p>
      {description && <p className="text-sm text-muted-foreground mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  className?: string;
  sortValue?: (row: T) => string | number;
};

/** DataTable — brand table with sticky header, built-in client-side pagination AND
 *  an optional pinned footer bar for SERVER-paginated lists.
 *  - Local data: when `rows` exceed one page (default 25, `pageSize`), the table
 *    paginates itself — the full-power bar sits in a footer pinned under the
 *    scroll area and only `pageSize` rows render at a time.
 *  - Server-paginated lists: pass `pagination={list.pagination}` (and
 *    `disablePagination`) to render the server bar in the SAME pinned footer —
 *    below-the-fold module bars were unreachable on tall pages (found on
 *    inventory: 70vh scroll area pushed the bar off-screen).
 *  Tables that fit on one page and pass no `pagination` render exactly as before. */
export function DataTable<T extends { id: string }>({
  columns, rows, loading, empty, onRowClick, maxHeight, pageSize = 25, disablePagination, pagination,
}: {
  columns: Column<T>[];
  rows: T[];
  loading?: boolean;
  empty?: React.ReactNode;
  onRowClick?: (row: T) => void;
  maxHeight?: string;
  pageSize?: number;
  disablePagination?: boolean;
  pagination?: { page: number; totalPages: number; onPage: (p: number) => void; total: number; pageSize?: number; onPageSizeChange?: (n: number) => void; from?: number; to?: number; label?: string };
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSize);

  // Reset to the first page when the DATA changes (search/filter/reload) — keyed
  // by content, not array identity: parents often pass freshly-mapped arrays, and
  // an identity-keyed effect would reset the page on every render. Render-time
  // adjustment pattern (see MoneyInput) — no effect needed.
  const resetKey = `${rows.length}:${rows[0]?.id ?? ''}:${rows[rows.length - 1]?.id ?? ''}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setPage(1);
  }

  const totalPages = Math.max(1, Math.ceil(rows.length / size));
  const activePage = Math.min(page, totalPages);
  const paginated = !disablePagination && rows.length > size;
  const view = paginated ? rows.slice((activePage - 1) * size, activePage * size) : rows;

  if (loading) return <Loading />;
  if (rows.length === 0) return <>{empty ?? <EmptyState title="No records yet" description="Records will appear here once created." />}</>;
  return (
    <div className="border rounded-xl shadow-sm overflow-hidden">
      {/* Viewport-aware default height: table + pinned footer should fit the
          viewport under typical page chrome so the pagination bar is visible
          WITHOUT page scrolling — clamped between a usable floor and the 70vh
          ceiling. Mobile subtracts more (filters stack vertically, page chrome
          is taller) than desktop (21rem ≈ header + page header + filters + KPIs). */}
      <div className={`overflow-auto ${maxHeight ?? 'max-h-[clamp(12rem,calc(100dvh_-_33rem),70vh)] sm:max-h-[clamp(16rem,calc(100dvh_-_21rem),70vh)]'}`} style={{ scrollbarWidth: 'thin' }}>
        <table className="w-full text-sm">
          <thead className="thead-brand sticky top-0 z-10">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`text-left font-semibold px-3 py-2.5 whitespace-nowrap ${c.className ?? ''}`}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((row) => (
              <tr
                key={row.id}
                className={`tr-hover border-t border-border/60 even:bg-muted/30 ${onRowClick ? 'cursor-pointer' : ''}`}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={`px-3 py-2.5 align-middle ${c.className ?? ''}`}>{c.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pagination ? (
        <div className="shrink-0 border-t bg-muted/40 px-3 py-2">
          <PaginationBar bare {...pagination} />
        </div>
      ) : paginated && (
        <div className="shrink-0 border-t bg-muted/40 px-3 py-2">
          <PaginationBar
            bare
            page={activePage} totalPages={totalPages} onPage={setPage}
            total={rows.length} pageSize={size} onPageSizeChange={setSize}
          />
        </div>
      )}
    </div>
  );
}

/** Money input working in minor units. Displays major units. */
export function MoneyInput({ value, onChange, placeholder, id, autoFocus, disabled, className }: {
  value: number; onChange: (minor: number) => void; placeholder?: string; id?: string; autoFocus?: boolean; disabled?: boolean;
  className?: string;
}) {
  const [text, setText] = useState(value ? (value / 100).toString() : '');
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    // External value changed — resync display (React render-time adjustment pattern)
    setPrevValue(value);
    setText(value ? (value / 100).toString() : '');
  }
  return (
    <Input
      id={id} inputMode="decimal" placeholder={placeholder ?? '0.00'} value={text} autoFocus={autoFocus} disabled={disabled}
      className={className}
      onChange={(e) => { setText(e.target.value); onChange(parseMoney(e.target.value)); }}
    />
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative">
      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
      <Input className="pl-8" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? 'Search…'} />
    </div>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, description, onConfirm, confirmLabel = 'Confirm', destructive }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string;
  onConfirm: () => void | Promise<void>; confirmLabel?: string; destructive?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <AlertDialogContent className="flex max-h-[92vh] flex-col overflow-hidden p-0 gap-0">
        <div className={`shrink-0 bg-gradient-to-r border-b px-6 py-4 ${destructive ? 'from-rose-800 via-rose-700 to-rose-600 border-rose-900/60' : 'from-navy-900 via-navy-800 to-navy-700 border-gold-500/60'}`}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">{title}</AlertDialogTitle>
            {description && <AlertDialogDescription className="text-white/75">{description}</AlertDialogDescription>}
          </AlertDialogHeader>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4" style={{ scrollbarWidth: 'thin' }}>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className={destructive ? 'bg-rose-600 hover:bg-rose-700 text-white' : ''}
              onClick={async (e) => {
                e.preventDefault();
                setBusy(true);
                try { await onConfirm(); onOpenChange(false); } finally { setBusy(false); }
              }}
            >
              {busy ? 'Working…' : confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Brand gradient header for dialogs (navy with gold hairline; rose/green/gold variants available).
 *  Rendered as a non-compressing flex child ABOVE the dialog's scroll area, so it
 *  stays permanently pinned while long content scrolls beneath it. */
export function GradientHeader({ title, description, icon, tone = 'navy' }: {
  title: React.ReactNode; description?: React.ReactNode; icon?: React.ReactNode; tone?: 'navy' | 'rose' | 'green' | 'gold';
}) {
  const grad = tone === 'rose'
    ? 'from-rose-800 via-rose-700 to-rose-600 border-rose-900/60'
    : tone === 'green'
      ? 'from-emerald-800 via-emerald-700 to-emerald-600 border-emerald-900/60'
      : tone === 'gold'
        ? 'from-gold-600 via-gold-500 to-gold-400 border-gold-700/60'
        : 'from-navy-900 via-navy-800 to-navy-700 border-gold-500/60';
  return (
    <div className={`shrink-0 bg-gradient-to-r ${grad} border-b px-5 sm:px-6 py-4 flex items-start gap-3`}>
      {icon && <div className="h-9 w-9 shrink-0 rounded-lg bg-white/15 flex items-center justify-center text-gold-300">{icon}</div>}
      <div className="min-w-0">
        <DialogTitle className="text-white leading-snug">{title}</DialogTitle>
        {description && <DialogDescription className="text-white/75 mt-1">{description}</DialogDescription>}
      </div>
    </div>
  );
}

export function FormDialog({ open, onOpenChange, title, description, children, footer, wide, size, icon, tone }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: React.ReactNode; description?: React.ReactNode;
  children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full' | 'receipt'; icon?: React.ReactNode; tone?: 'navy' | 'rose' | 'green' | 'gold';
}) {
  // Dialogs are sized by CONTENT/NATURE, not blanket-wide:
  //   receipt (448px) — printable receipt paper (sales/refund receipts)
  //   md (512px)      — simple forms
  //   xl (768px)      — working forms with line editors + detail views with tables
  //   2xl/full        — only the densest multi-table views (e.g. product view)
  // wide=true (legacy) maps to xl.
  const s = size ?? (wide ? 'xl' : 'md');
  const sizeCls: Record<string, string> = {
    sm: 'sm:max-w-md',
    md: '',
    lg: 'sm:max-w-2xl',
    xl: 'sm:max-w-3xl',
    '2xl': 'sm:max-w-3xl md:max-w-4xl lg:max-w-5xl',
    full: 'sm:max-w-4xl md:max-w-5xl lg:max-w-6xl',
    receipt: 'sm:max-w-md',
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Flex column shell: the gradient header stays PINNED at the top, the body is
          the only scrolling region, and the footer stays pinned at the bottom —
          so the header remains visible no matter how long the content is. */}
      <DialogContent className={`flex max-h-[92vh] flex-col overflow-hidden p-0 gap-0 ${sizeCls[s]} [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white`}>
        <GradientHeader title={title} description={description} icon={icon} tone={tone} />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4" style={{ scrollbarWidth: 'thin' }}>{children}</div>
        {footer && (
          <div className="shrink-0 border-t bg-muted/60 px-5 sm:px-6 py-4">
            <DialogFooter>{footer}</DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Field({ label, children, hint, required }: { label: string; children: React.ReactNode; hint?: string; required?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}{required && <span className="text-rose-600 ml-0.5">*</span>}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** StatCard — solid brand-colored KPI card. Each card carries its own color. */
export function StatCard({ title, value, sub, icon, tone }: {
  title: string; value: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode;
  tone?: 'navy' | 'green' | 'gold' | 'rose' | 'teal' | 'sky' | 'violet' | 'slate' | 'warning' | 'danger' | 'success' | 'default';
}) {
  // Legacy semantic tones map onto brand colors so every KPI card is solid-colored.
  const key = tone === 'warning' ? 'gold' : tone === 'danger' ? 'rose' : tone === 'success' ? 'green' : tone;
  const solid: Record<string, string> = {
    navy: 'from-navy-600 to-navy-800',
    green: 'from-emerald-500 to-emerald-700',
    gold: 'from-gold-500 to-gold-700',
    rose: 'from-rose-500 to-rose-700',
    teal: 'from-teal-500 to-teal-700',
    sky: 'from-sky-500 to-sky-700',
    violet: 'from-violet-500 to-violet-700',
    slate: 'from-slate-600 to-slate-800',
  };
  if (key && key !== 'default' && solid[key]) {
    return (
      <div className={`group relative overflow-hidden rounded-xl bg-gradient-to-br ${solid[key]} p-4 text-white shadow-md transition-all duration-300 hover:-translate-y-1 hover:shadow-xl animate-in fade-in slide-in-from-bottom-3 duration-500`}>
        <div className="pointer-events-none absolute -right-5 -top-5 h-20 w-20 rounded-full bg-white/10" aria-hidden />
        <div className="pointer-events-none absolute -right-10 top-8 h-14 w-14 rounded-full bg-white/10" aria-hidden />
        <div className="relative flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-white/80 font-medium uppercase tracking-wide">{title}</p>
            <p className="text-xl font-semibold mt-1 text-white">{value}</p>
            {sub && <p className="text-xs text-white/70 mt-1">{sub}</p>}
          </div>
          {icon && <div className="shrink-0 rounded-lg bg-white/20 p-2 text-white transition-transform duration-300 group-hover:scale-110">{icon}</div>}
        </div>
      </div>
    );
  }
  return (
    <Card className="transition-all duration-300 hover:shadow-lg animate-in fade-in slide-in-from-bottom-3 duration-500">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">{title}</p>
            <p className="text-xl font-semibold mt-1">{value}</p>
            {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
          </div>
          {icon && <div className="text-muted-foreground/60">{icon}</div>}
        </div>
      </CardContent>
    </Card>
  );
}

/** Generic list hook with search + pagination.
 * Task 67 — offline reads: every successful fetch is snapshotted into
 * IndexedDB; when the server is unreachable the last snapshot is served with
 * its age (offlineAt) instead of collapsing to an empty table. Modules surface
 * `offlineAt` as an honest "cached" banner. */
export function useList<T>(path: string | null, params: Record<string, string | number | boolean | null | undefined> = {}, deps: any[] = []) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offlineAt, setOfflineAt] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async (p?: number) => {
    if (!path) return;
    setLoading(true);
    setError(null);
    const query = qs({ ...params, page: p ?? page, pageSize, q });
    const cacheKey = `${path}${query}`;
    try {
      const data = await apiGet<any>(cacheKey);
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
      setOfflineAt(null);
      // Snapshot for the next time this exact query runs offline.
      cacheListSnapshot(cacheKey, { items: data.items ?? [], total: data.total ?? 0 }).catch(() => {});
    } catch (err) {
      // fetch throws TypeError when the server is unreachable — that is the
      // offline signature (and the honest fallback below), not a server error.
      const unreachable = err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine);
      if (unreachable) {
        const snap = await loadListSnapshot<{ items: T[]; total: number }>(cacheKey).catch(() => null);
        if (snap) {
          setItems(snap.data?.items ?? []);
          setTotal(snap.data?.total ?? 0);
          setOfflineAt(snap.cachedAt);
          return; // loading=false via finally; error stays null — cached data IS the view
        }
        setError('You are offline and this list has not been cached on this device yet. It will load the moment the connection returns.');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [path, page, pageSize, q, JSON.stringify(params), ...deps]);

  useEffect(() => { load(page); }, [load]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // Search and page-size changes must land back on page 1 — staying on page 7
  // of a fresh result set shows an empty table (classic pagination trap).
  // useCallback: these setters appear in modules' effect deps (search debounce);
  // a fresh identity every render would refire those effects and snap the page
  // back to 1 right after ANY navigation (found live on products).
  const setQFirst = useCallback((v: string) => { setQ(v); setPage(1); }, []);
  const setPageSizeFirst = useCallback((n: number) => { setPageSize(n); setPage(1); }, []);
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return {
    items, total, page, pageSize, q, loading, error, offlineAt, totalPages, from, to,
    setPage, setPageSize: setPageSizeFirst, setQ: setQFirst, refresh: () => load(page), reload: load,
    // Convenience spread for <PaginationBar {...list.pagination} /> — full-power
    // bar (numbered pages, jump-to-page, page-size selector, range summary).
    pagination: {
      page, totalPages, onPage: setPage, total, pageSize,
      onPageSizeChange: setPageSizeFirst, from, to,
    },
  };
}

/** Compact page-number window: 1 … c-1 c c+1 … N (edges kept, middle collapsed). */
function pageWindow(current: number, totalPages: number): (number | '…')[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, '…', totalPages];
  if (current >= totalPages - 3) return [1, '…', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  return [1, '…', current - 1, current, current + 1, '…', totalPages];
}

/** Powerful pagination bar — first/prev/numbered/next/last, jump-to-page,
 *  page-size selector and a range summary. Everything degrades gracefully:
 *  without pageSize/onPageSizeChange it still gives numbered pages + jump;
 *  a single page shows only the record count. */
export function PaginationBar({ page, totalPages, onPage, total, pageSize, onPageSizeChange, from, to, label = 'records', bare }: {
  page: number; totalPages: number; onPage: (p: number) => void; total: number;
  pageSize?: number; onPageSizeChange?: (n: number) => void; from?: number; to?: number; label?: string; bare?: boolean;
}) {
  const [jump, setJump] = useState('');
  const rangeFrom = from ?? (total === 0 ? 0 : (page - 1) * (pageSize ?? 0) + 1);
  const rangeTo = to ?? (pageSize ? Math.min(page * pageSize, total) : total);
  const rootCls = `flex items-center justify-between gap-x-4 gap-y-2 flex-wrap ${bare ? '' : 'mt-2'}`;

  const summary = pageSize
    ? `Showing ${rangeFrom.toLocaleString('en-GH')}–${rangeTo.toLocaleString('en-GH')} of ${total.toLocaleString('en-GH')} ${label}`
    : `${total.toLocaleString('en-GH')} ${total === 1 ? label.replace(/s$/, '') : label}`;

  if (totalPages <= 1) {
    return (
      <div className={rootCls}>
        <p className="text-xs text-muted-foreground">{summary}</p>
        {onPageSizeChange && <PageSizeSelect pageSize={pageSize!} onChange={onPageSizeChange} />}
      </div>
    );
  }

  const go = (p: number) => {
    const target = Math.min(Math.max(1, p), totalPages);
    if (target !== page) { onPage(target); setJump(''); }
  };

  return (
    <nav aria-label="Table pagination" className={rootCls}>
      <div className="flex items-center gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground whitespace-nowrap">{summary}</p>
        {onPageSizeChange && <PageSizeSelect pageSize={pageSize!} onChange={onPageSizeChange} />}
      </div>
      <div className="flex items-center gap-1 flex-wrap">
        <PageBtn label="First page" disabled={page <= 1} onClick={() => go(1)}><ChevronsLeft className="h-4 w-4" /></PageBtn>
        <PageBtn label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)}><ChevronLeft className="h-4 w-4" /></PageBtn>
        {pageWindow(page, totalPages).map((p, i) =>
          p === '…'
            ? <span key={`e${i}`} className="px-1 text-xs text-muted-foreground select-none" aria-hidden>…</span>
            : (
              <button
                key={p} type="button" onClick={() => go(p)} aria-label={`Page ${p}`} aria-current={p === page ? 'page' : undefined}
                className={`h-8 min-w-8 px-2 rounded-md text-sm border transition-colors ${
                  p === page
                    ? 'bg-gold-500 text-navy-950 font-semibold border-gold-500 shadow-sm'
                    : 'bg-background hover:bg-muted border-border'
                }`}
              >
                {p.toLocaleString('en-GH')}
              </button>
            )
        )}
        <PageBtn label="Next page" disabled={page >= totalPages} onClick={() => go(page + 1)}><ChevronRight className="h-4 w-4" /></PageBtn>
        <PageBtn label="Last page" disabled={page >= totalPages} onClick={() => go(totalPages)}><ChevronsRight className="h-4 w-4" /></PageBtn>
        {/* Jump-to-page */}
        <span className="hidden sm:flex items-center gap-1 ml-1">
          <label className="sr-only" htmlFor={`jump-page-${page}-${totalPages}`}>Jump to page</label>
          <Input
            id={`jump-page-${page}-${totalPages}`}
            inputMode="numeric" value={jump} placeholder="Page #"
            onChange={(e) => setJump(e.target.value.replace(/[^0-9]/g, ''))}
            onKeyDown={(e) => { if (e.key === 'Enter' && jump) go(parseInt(jump, 10)); }}
            className="h-8 w-16 text-center text-sm"
          />
          <Button type="button" variant="outline" size="sm" className="h-8 px-2" disabled={!jump} onClick={() => go(parseInt(jump, 10))} aria-label="Go to page">
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </span>
      </div>
    </nav>
  );
}

function PageBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" variant="outline" size="sm" className="h-8 w-8 p-0" disabled={disabled} onClick={onClick} aria-label={label} title={label}>
      {children}
    </Button>
  );
}

function PageSizeSelect({ pageSize, onChange }: { pageSize: number; onChange: (n: number) => void }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-xs text-muted-foreground whitespace-nowrap">Per page</span>
      <Select value={String(pageSize)} onValueChange={(v) => onChange(parseInt(v, 10))}>
        <SelectTrigger className="h-8 w-[72px] text-xs" aria-label="Rows per page"><SelectValue /></SelectTrigger>
        <SelectContent>
          {[10, 25, 50, 100].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
        </SelectContent>
      </Select>
    </span>
  );
}

export function formatDate(d: string | Date | null | undefined, withTime = true): string {
  if (!d) return '—';
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'Africa/Accra',
  });
}

export function formatQty(n: number | null | undefined): string {
  return (n ?? 0).toLocaleString('en-GH');
}

export function Badge2({ children, tone = 'slate', title }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'amber' | 'rose' | 'sky' | 'navy' | 'gold'; title?: string }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-800',
    amber: 'bg-amber-100 text-amber-800',
    rose: 'bg-rose-100 text-rose-800',
    sky: 'bg-sky-100 text-sky-800',
    navy: 'bg-navy-100 text-navy-800',
    gold: 'bg-gold-100 text-gold-900',
  };
  // Task 81 — optional title: the honest error/hint tooltip used across the
  // comms badges (also fixes the long-standing title-typing complaints).
  return <Badge variant="outline" className={`${tones[tone]} border-transparent`} {...(title ? { title } : {})}>{children}</Badge>;
}
