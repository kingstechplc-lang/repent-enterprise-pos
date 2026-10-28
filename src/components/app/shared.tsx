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
import { useToast } from '@/hooks/use-toast';
import { Search, Inbox } from 'lucide-react';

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

export function DataTable<T extends { id: string }>({
  columns, rows, loading, empty, onRowClick, maxHeight,
}: {
  columns: Column<T>[];
  rows: T[];
  loading?: boolean;
  empty?: React.ReactNode;
  onRowClick?: (row: T) => void;
  maxHeight?: string;
}) {
  if (loading) return <Loading />;
  if (rows.length === 0) return <>{empty ?? <EmptyState title="No records yet" description="Records will appear here once created." />}</>;
  return (
    <div className={`border rounded-lg overflow-auto ${maxHeight ?? 'max-h-[70vh]'}`} style={{ scrollbarWidth: 'thin' }}>
      <table className="w-full text-sm">
        <thead className="bg-muted/60 sticky top-0 z-10">
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`text-left font-medium px-3 py-2.5 whitespace-nowrap ${c.className ?? ''}`}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className={`border-t hover:bg-muted/40 ${onRowClick ? 'cursor-pointer' : ''}`}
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
  );
}

/** Money input working in minor units. Displays major units. */
export function MoneyInput({ value, onChange, placeholder, id, autoFocus, disabled }: {
  value: number; onChange: (minor: number) => void; placeholder?: string; id?: string; autoFocus?: boolean; disabled?: boolean;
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
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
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
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function FormDialog({ open, onOpenChange, title, description, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string;
  children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={wide ? 'max-w-3xl max-h-[90vh] overflow-y-auto' : 'max-w-lg max-h-[90vh] overflow-y-auto'}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        {footer && <DialogFooter>{footer}</DialogFooter>}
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

export function StatCard({ title, value, sub, icon, tone }: {
  title: string; value: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode; tone?: 'default' | 'warning' | 'danger' | 'success';
}) {
  const toneCls = tone === 'warning' ? 'text-amber-600' : tone === 'danger' ? 'text-rose-600' : tone === 'success' ? 'text-emerald-600' : '';
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">{title}</p>
            <p className={`text-xl font-semibold mt-1 ${toneCls}`}>{value}</p>
            {sub && <p className="text-xs text-muted-foreground mt-1">{sub}</p>}
          </div>
          {icon && <div className="text-muted-foreground/60">{icon}</div>}
        </div>
      </CardContent>
    </Card>
  );
}

/** Generic list hook with search + pagination. */
export function useList<T>(path: string | null, params: Record<string, string | number | boolean | null | undefined> = {}, deps: any[] = []) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();

  const load = useCallback(async (p?: number) => {
    if (!path) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<any>(`${path}${qs({ ...params, page: p ?? page, pageSize, q })}`);
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [path, page, pageSize, q, JSON.stringify(params), ...deps]);

  useEffect(() => { load(page); }, [load]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return {
    items, total, page, pageSize, q, loading, error, totalPages,
    setPage, setPageSize, setQ, refresh: () => load(page), reload: load,
  };
}

export function PaginationBar({ page, totalPages, onPage, total }: { page: number; totalPages: number; onPage: (p: number) => void; total: number }) {
  if (totalPages <= 1) return <p className="text-xs text-muted-foreground mt-2">{total} record{total === 1 ? '' : 's'}</p>;
  return (
    <div className="flex items-center justify-between mt-2">
      <p className="text-xs text-muted-foreground">{total} record{total === 1 ? '' : 's'}</p>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <span className="text-xs px-2">{page} / {totalPages}</span>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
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

export function Badge2({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'amber' | 'rose' | 'sky' }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-800',
    amber: 'bg-amber-100 text-amber-800',
    rose: 'bg-rose-100 text-rose-800',
    sky: 'bg-sky-100 text-sky-800',
  };
  return <Badge variant="outline" className={`${tones[tone]} border-transparent`}>{children}</Badge>;
}
