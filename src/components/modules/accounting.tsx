'use client';
// Repent Enterprise — accounting module: chart of accounts, journal register
// (view / manual entries / reversals) and financial reports (trial balance,
// profit & loss, general ledger). Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, Badge2,
  SearchInput, PaginationBar, formatDate, formatMoney, Loading, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { ACCOUNT_TYPES } from '@/lib/types';
import { Plus, BookOpen, ArrowLeftRight, BarChart3, Trash2, Undo2, Printer, Download } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type AccountRow = {
  id: string; code: string; name: string; type: string; subtype: string | null;
  isActive: boolean; isSystem: boolean; totalDebit: number; totalCredit: number; balance: number;
};

type JournalRow = {
  id: string; entryDate: string; memo: string; refType: string | null; refId: string | null;
  source: string; status: string; totalDebit: number; totalCredit: number; lineCount: number; createdBy: string | null;
};

type JournalLine = {
  id: string; accountId: string; accountCode: string; accountName: string;
  accountType: string; debit: number; credit: number; memo: string | null;
};

type JournalDetail = {
  id: string; entryDate: string; memo: string; refType: string | null; refId: string | null;
  source: string; status: string; reversalOfId: string | null; reversedByEntryId: string | null;
  createdBy: string | null; createdAt: string; totalDebit: number; totalCredit: number; lines: JournalLine[];
};

type TrialBalanceData = {
  rows: { id: string; code: string; name: string; type: string; totalDebit: number; totalCredit: number; debit: number; credit: number }[];
  totalDebit: number; totalCredit: number; balanced: boolean;
};

type PLLine = { id: string; code: string; name: string; amount: number };
type PLData = {
  from: string; to: string; revenue: PLLine[]; expenses: PLLine[];
  totalRevenue: number; totalExpenses: number; grossProfit: number; netProfit: number; note: string;
};

type GLData = {
  account: { id: string; code: string; name: string; type: string };
  from: string | null; to: string | null; openingBalance: number; closingBalance: number;
  rows: { id: string; entryId: string; entryDate: string; memo: string; refType: string | null; source: string; status: string; createdBy: string | null; debit: number; credit: number; balance: number }[];
};

const TYPE_TONES: Record<string, 'sky' | 'amber' | 'slate' | 'green' | 'rose'> = {
  ASSET: 'sky', LIABILITY: 'amber', EQUITY: 'slate', REVENUE: 'green', EXPENSE: 'rose',
};

function monthStartStr(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}
function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Print stylesheet: only the element with id="pl-print" is printed. */
function PrintStyles() {
  return (
    <style>{`
      @media print {
        body * { visibility: hidden; }
        #pl-print, #pl-print * { visibility: visible; }
        #pl-print {
          position: absolute; left: 0; top: 0; width: 100%;
          max-height: none; overflow: visible; border: none; box-shadow: none; margin: 0;
        }
        @page { margin: 12mm; }
      }
    `}</style>
  );
}

// =====================================================================
// Module
// =====================================================================

export default function AccountingModule() {
  const [tab, setTab] = useState('coa');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsKey, setAccountsKey] = useState(0);

  const loadAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      const d = await apiGet<{ items: AccountRow[] }>('/api/accounting/accounts');
      setAccounts(d.items ?? []);
    } catch {
      setAccounts([]);
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  useEffect(() => { void loadAccounts(); }, [loadAccounts, accountsKey]);

  return (
    <div>
      <PageHeader
        title="Accounting"
        description="Double-entry books — every sale, return, receipt, payment and expense posts here automatically. Corrections are made with reversals, never edits."
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3">
          <TabsTrigger value="coa"><BookOpen className="h-4 w-4 mr-1.5" />Chart of Accounts</TabsTrigger>
          <TabsTrigger value="journal"><ArrowLeftRight className="h-4 w-4 mr-1.5" />Journal</TabsTrigger>
          <TabsTrigger value="reports"><BarChart3 className="h-4 w-4 mr-1.5" />Reports</TabsTrigger>
        </TabsList>
        <TabsContent value="coa">
          <CoaTab
            accounts={accounts}
            loading={accountsLoading}
            onChanged={() => setAccountsKey((k) => k + 1)}
          />
        </TabsContent>
        <TabsContent value="journal">
          <JournalTab accounts={accounts} />
        </TabsContent>
        <TabsContent value="reports">
          <ReportsTab accounts={accounts} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// =====================================================================
// Tab 1: Chart of Accounts
// =====================================================================

function CoaTab({ accounts, loading, onChanged }: { accounts: AccountRow[]; loading: boolean; onChanged: () => void }) {
  const { user } = useApp();
  const canManage = can(user, 'accounting.manage');
  const [addOpen, setAddOpen] = useState(false);

  const columns: Column<AccountRow>[] = [
    { key: 'code', header: 'Code', render: (r) => <span className="font-mono font-medium">{r.code}</span> },
    {
      key: 'name',
      header: 'Account',
      render: (r) => (
        <div>
          <p className="font-medium">{r.name}{r.isSystem && <span className="ml-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">system</span>}</p>
          {r.subtype && <p className="text-xs text-muted-foreground">{r.subtype}</p>}
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (r) => <Badge2 tone={TYPE_TONES[r.type] ?? 'slate'}>{r.type}</Badge2> },
    { key: 'totalDebit', header: 'Debits', className: 'text-right hidden md:table-cell', render: (r) => <Money minor={r.totalDebit} className="text-muted-foreground" /> },
    { key: 'totalCredit', header: 'Credits', className: 'text-right hidden md:table-cell', render: (r) => <Money minor={r.totalCredit} className="text-muted-foreground" /> },
    {
      key: 'balance',
      header: 'Balance',
      className: 'text-right',
      render: (r) => (
        <Money minor={r.balance} className={`tabular-nums font-medium ${r.balance < 0 ? 'text-rose-600' : r.balance === 0 ? 'text-muted-foreground' : ''}`} />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (r.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="rose">inactive</Badge2>),
    },
  ];

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3">
        <p className="text-sm text-muted-foreground">
          {accounts.length} accounts · balances are net of posted entries (reversals cancel their originals)
        </p>
        {canManage && (
          <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" />Add Account</Button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={accounts}
        loading={loading}
        empty={<EmptyState title="No accounts" description="The chart of accounts is created during setup." />}
      />
      {canManage && <AddAccountDialog open={addOpen} onOpenChange={setAddOpen} onAdded={onChanged} />}
    </div>
  );
}

function AddAccountDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (o: boolean) => void; onAdded: () => void }) {
  const { toast } = useToast();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('EXPENSE');
  const [subtype, setSubtype] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCode('');
      setName('');
      setType('EXPENSE');
      setSubtype('');
    }
  }, [open]);

  const submit = async () => {
    if (code.trim().length < 2 || name.trim().length < 2) {
      toast({ title: 'Enter an account code (min 2 chars) and name', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPost('/api/accounting/accounts', { code: code.trim(), name: name.trim(), type, subtype: subtype.trim() || undefined });
      toast({ title: 'Account added', description: `${code.trim()} — ${name.trim()}` });
      onOpenChange(false);
      onAdded();
    } catch (err) {
      toast({ title: 'Could not add account', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add Account"
      description="Add a custom account to the chart. System accounts are managed by the platform."
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={submit}>{busy ? 'Adding…' : 'Add account'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-[130px_1fr] gap-3">
          <Field label="Code" required>
            <Input className="bg-background font-mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6060" />
          </Field>
          <Field label="Name" required>
            <Input className="bg-background" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Professional Fees" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type" required>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="bg-background" aria-label="Account type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ACCOUNT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Subtype" hint="Optional, e.g. Operating">
            <Input className="bg-background" value={subtype} onChange={(e) => setSubtype(e.target.value)} />
          </Field>
        </div>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Tab 2: Journal
// =====================================================================

function JournalTab({ accounts }: { accounts: AccountRow[] }) {
  const { user } = useApp();
  const canManage = can(user, 'accounting.manage');
  const [statusFilter, setStatusFilter] = useState('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const list = useList<JournalRow>('/api/accounting/journals', {
    status: statusFilter === 'all' ? undefined : statusFilter,
    accountId: accountFilter === 'all' ? undefined : accountFilter,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const columns: Column<JournalRow>[] = [
    { key: 'date', header: 'Date', render: (r) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(r.entryDate, false)}</span> },
    {
      key: 'memo',
      header: 'Memo',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium truncate max-w-[260px]">{r.memo}</p>
          <p className="text-xs text-muted-foreground">
            {r.refType ?? '—'}{r.source !== 'SYSTEM' ? ` · ${r.source.toLowerCase()}` : ''}
          </p>
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => (r.status === 'POSTED' ? <Badge2 tone="green">posted</Badge2> : <Badge2 tone="rose">reversed</Badge2>) },
    { key: 'lines', header: 'Lines', className: 'text-center hidden sm:table-cell', render: (r) => <span className="tabular-nums text-muted-foreground">{r.lineCount}</span> },
    { key: 'debit', header: 'Amount', className: 'text-right', render: (r) => <Money minor={r.totalDebit} className="tabular-nums font-medium" /> },
    { key: 'by', header: 'By', className: 'hidden lg:table-cell', render: (r) => <span className="text-muted-foreground">{r.createdBy ?? 'System'}</span> },
  ];

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={(v) => { list.setQ(v); list.setPage(1); }} placeholder="Search memo or reference…" />
        </div>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); list.setPage(1); }}>
          <SelectTrigger className="w-full sm:w-[150px] bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="POSTED">Posted</SelectItem>
            <SelectItem value="REVERSED">Reversed</SelectItem>
          </SelectContent>
        </Select>
        <Select value={accountFilter} onValueChange={(v) => { setAccountFilter(v); list.setPage(1); }}>
          <SelectTrigger className="w-full sm:w-[210px] bg-background" aria-label="Filter by account"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All accounts</SelectItem>
            {accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.code} — {a.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex gap-2">
          <Input type="date" className="bg-background w-full sm:w-auto" aria-label="From date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); list.setPage(1); }} />
          <Input type="date" className="bg-background w-full sm:w-auto" aria-label="To date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); list.setPage(1); }} />
        </div>
        {canManage && (
          <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4" />New Entry</Button>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(r) => setSelectedId(r.id)}
        empty={<EmptyState title="No journal entries" description="No entries match these filters." />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      <JournalDetailDialog
        entryId={selectedId}
        onClose={() => setSelectedId(null)}
        onReversed={() => list.refresh()}
      />

      {canManage && (
        <ManualEntryDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          accounts={accounts}
          onPosted={() => list.refresh()}
        />
      )}
    </div>
  );
}

function JournalDetailDialog({ entryId, onClose, onReversed }: { entryId: string | null; onClose: () => void; onReversed: () => void }) {
  const { user } = useApp();
  const canManage = can(user, 'accounting.manage');
  const { toast } = useToast();
  const [entry, setEntry] = useState<JournalDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!entryId) {
      setEntry(null);
      return;
    }
    let cancel = false;
    setLoading(true);
    apiGet<JournalDetail>(`/api/accounting/journals/${entryId}`)
      .then((d) => { if (!cancel) setEntry(d); })
      .catch((err) => {
        if (!cancel) {
          setEntry(null);
          toast({ title: 'Could not load entry', description: errorMessage(err), variant: 'destructive' });
        }
      })
      .finally(() => { if (!cancel) setLoading(false); });
    return () => { cancel = true; };
  }, [entryId, toast]);

  const submitReverse = async () => {
    if (!entry || reason.trim().length < 4) {
      toast({ title: 'A reason is required (min 4 characters)', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPost(`/api/accounting/journals/${entry.id}`, { reason: reason.trim() });
      toast({ title: 'Entry reversed', description: 'An inverse entry has been posted; the books remain balanced.' });
      setReverseOpen(false);
      setReason('');
      onReversed();
      onClose();
    } catch (err) {
      toast({ title: 'Could not reverse entry', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <FormDialog
        open={!!entryId}
        onOpenChange={(o) => !o && onClose()}
        size="full"
        icon={<ArrowLeftRight className="h-5 w-5" />}
        title="Journal Entry"
        description={entry ? `${formatDate(entry.entryDate, false)} · ${entry.refType ?? 'Manual'} · ${entry.source.toLowerCase()}` : undefined}
        footer={
          entry ? (
            <>
              {canManage && entry.status === 'POSTED' && (
                <Button variant="destructive" onClick={() => setReverseOpen(true)}>
                  <Undo2 className="h-4 w-4" /> Reverse entry
                </Button>
              )}
              <Button variant="outline" onClick={onClose}>Close</Button>
            </>
          ) : undefined
        }
      >
        {loading && !entry ? (
          <Loading rows={4} />
        ) : entry ? (
          <div>
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="min-w-0">
                <p className="font-medium">{entry.memo}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Posted by {entry.createdBy ?? 'System'} on {formatDate(entry.createdAt)}
                </p>
              </div>
              {entry.status === 'POSTED' ? <Badge2 tone="green">posted</Badge2> : <Badge2 tone="rose">reversed</Badge2>}
            </div>
            {entry.status === 'REVERSED' && (
              <p className="mb-3 rounded-md bg-rose-50 border border-rose-100 px-3 py-2 text-xs text-rose-700">
                This entry has been reversed — its inverse entry cancels every line. Balances already reflect this.
              </p>
            )}
            <div className="border rounded-lg overflow-auto max-h-[50vh]">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 sticky top-0">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Account</th>
                    <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Line memo</th>
                    <th className="text-right font-medium px-3 py-2">Debit</th>
                    <th className="text-right font-medium px-3 py-2">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.lines.map((l) => (
                    <tr key={l.id} className="border-t">
                      <td className="px-3 py-2">
                        <span className="font-mono text-xs text-muted-foreground mr-1.5">{l.accountCode}</span>
                        {l.accountName}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground hidden sm:table-cell">{l.memo ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.debit > 0 ? <Money minor={l.debit} /> : ''}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.credit > 0 ? <Money minor={l.credit} /> : ''}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t bg-muted/40">
                  <tr>
                    <td className="px-3 py-2 font-medium" colSpan={2}>Totals</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums"><Money minor={entry.totalDebit} /></td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums"><Money minor={entry.totalCredit} /></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground py-6 text-center">Entry not found.</p>
        )}
      </FormDialog>

      <FormDialog
        open={reverseOpen}
        onOpenChange={(o) => { if (!busy) setReverseOpen(o); }}
        title="Reverse journal entry?"
        description={entry ? `"${entry.memo}" — an inverse entry will be posted and the original marked REVERSED. The books stay balanced.` : ''}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => setReverseOpen(false)}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={submitReverse}>{busy ? 'Reversing…' : 'Reverse entry'}</Button>
          </>
        }
      >
        <Field label="Reason" required hint="Recorded in the audit log and on the reversal memo.">
          <Textarea className="bg-background" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Posted to the wrong account" />
        </Field>
      </FormDialog>
    </>
  );
}

type EditLine = { accountId: string; debit: number; credit: number };

function ManualEntryDialog({
  open, onOpenChange, accounts, onPosted,
}: { open: boolean; onOpenChange: (o: boolean) => void; accounts: AccountRow[]; onPosted: () => void }) {
  const { toast } = useToast();
  const [entryDate, setEntryDate] = useState(todayStr());
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<EditLine[]>([
    { accountId: '', debit: 0, credit: 0 },
    { accountId: '', debit: 0, credit: 0 },
  ]);
  const [busy, setBusy] = useState(false);

  const activeAccounts = accounts.filter((a) => a.isActive);

  useEffect(() => {
    if (open) {
      setEntryDate(todayStr());
      setMemo('');
      setLines([
        { accountId: '', debit: 0, credit: 0 },
        { accountId: '', debit: 0, credit: 0 },
      ]);
    }
  }, [open]);

  const setLine = (i: number, patch: Partial<EditLine>) => {
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  };

  const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
  const diff = totalDebit - totalCredit;

  const lineValid = (l: EditLine) => !!l.accountId && (l.debit > 0 || l.credit > 0) && !(l.debit > 0 && l.credit > 0);
  const invalidRows = lines.filter((l) => (l.debit > 0 || l.credit > 0) && !lineValid(l));
  const validCount = lines.filter(lineValid).length;
  const canSubmit = validCount >= 2 && invalidRows.length === 0 && totalDebit === totalCredit && totalDebit > 0;

  const submit = async () => {
    if (memo.trim().length < 3) {
      toast({ title: 'Enter a memo (min 3 characters)', variant: 'destructive' });
      return;
    }
    if (!canSubmit) {
      toast({ title: 'Entry is not ready', description: 'Each line needs an account with either a debit or a credit, and debits must equal credits.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPost('/api/accounting/journals', {
        entryDate,
        memo: memo.trim(),
        lines: lines.filter(lineValid).map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })),
      });
      toast({ title: 'Journal entry posted', description: `${memo.trim()} — ${formatMoney(totalDebit)}` });
      onOpenChange(false);
      onPosted();
    } catch (err) {
      toast({ title: 'Could not post entry', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!busy) onOpenChange(o); }}
      size="2xl"
      title="New Journal Entry"
      description="Manual double-entry posting. Debits must equal credits before the entry can be saved."
      footer={
        <>
          <div className="mr-auto text-sm flex flex-col sm:flex-row gap-x-4 gap-y-0.5">
            <span className="text-muted-foreground">Debits <span className="font-medium text-foreground"><Money minor={totalDebit} /></span></span>
            <span className="text-muted-foreground">Credits <span className="font-medium text-foreground"><Money minor={totalCredit} /></span></span>
            {diff === 0 && totalDebit > 0 ? (
              <span className="text-emerald-600 font-medium">balanced ✓</span>
            ) : (
              <span className="text-amber-600 font-medium">difference <Money minor={Math.abs(diff)} /></span>
            )}
          </div>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy || !canSubmit} onClick={submit}>{busy ? 'Posting…' : 'Post entry'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-3">
          <Field label="Date" required>
            <Input type="date" className="bg-background" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
          </Field>
          <Field label="Memo" required>
            <Input className="bg-background" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="e.g. Depreciation for March" />
          </Field>
        </div>

        <div className="border rounded-lg overflow-hidden">
          <div className="grid grid-cols-[1fr_110px_110px_36px] gap-2 bg-muted/60 px-3 py-2 text-xs font-medium">
            <span>Account</span>
            <span className="text-right">Debit</span>
            <span className="text-right">Credit</span>
            <span />
          </div>
          <div className="divide-y">
            {lines.map((l, i) => {
              const bad = (l.debit > 0 || l.credit > 0) && !lineValid(l);
              return (
                <div key={i} className={`grid grid-cols-[1fr_110px_110px_36px] gap-2 px-3 py-2 items-center ${bad ? 'bg-rose-50/60' : ''}`}>
                  <Select value={l.accountId || 'none'} onValueChange={(v) => setLine(i, { accountId: v === 'none' ? '' : v })}>
                    <SelectTrigger className="bg-background h-9" aria-label={`Line ${i + 1} account`}>
                      <SelectValue placeholder="Select account" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Select account…</SelectItem>
                      {activeAccounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.code} — {a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <MoneyInput value={l.debit} onChange={(v) => setLine(i, { debit: v })} disabled={l.credit > 0} />
                  <MoneyInput value={l.credit} onChange={(v) => setLine(i, { credit: v })} disabled={l.debit > 0} />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-rose-600"
                    aria-label={`Remove line ${i + 1}`}
                    disabled={lines.length <= 2}
                    onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
          </div>
          <button
            className="w-full text-sm text-emerald-700 hover:bg-emerald-50 py-2 border-t transition-colors"
            onClick={() => setLines((ls) => [...ls, { accountId: '', debit: 0, credit: 0 }])}
          >
            + Add line
          </button>
        </div>
        {invalidRows.length > 0 && (
          <p className="text-xs text-rose-600">
            Highlighted lines need an account, and an amount on exactly one side (debit or credit).
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {validCount} valid line{validCount === 1 ? '' : 's'} — at least 2 required, balanced to post.
        </p>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Tab 3: Reports
// =====================================================================

function ReportsTab({ accounts }: { accounts: AccountRow[] }) {
  const [report, setReport] = useState('trial_balance');
  return (
    <Tabs value={report} onValueChange={setReport}>
      <TabsList className="mb-3">
        <TabsTrigger value="trial_balance">Trial Balance</TabsTrigger>
        <TabsTrigger value="profit_loss">Profit &amp; Loss</TabsTrigger>
        <TabsTrigger value="general_ledger">General Ledger</TabsTrigger>
      </TabsList>
      <TabsContent value="trial_balance"><TrialBalanceReport /></TabsContent>
      <TabsContent value="profit_loss"><ProfitLossReport /></TabsContent>
      <TabsContent value="general_ledger"><GeneralLedgerReport accounts={accounts} /></TabsContent>
    </Tabs>
  );
}

function TrialBalanceReport() {
  const [data, setData] = useState<TrialBalanceData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiGet<TrialBalanceData>('/api/accounting/reports?type=trial_balance'));
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (loading) return <Loading rows={8} />;
  if (!data) return <EmptyState title="Report unavailable" description="Could not load the trial balance." />;

  const exportCsv = () => {
    downloadCsv(`trial-balance-${todayStr()}.csv`, [
      ['Code', 'Account', 'Type', 'Debit', 'Credit'],
      ...data.rows.map((r) => [r.code, r.name, r.type, (r.debit / 100).toFixed(2), (r.credit / 100).toFixed(2)]),
      ['', 'TOTALS', '', (data.totalDebit / 100).toFixed(2), (data.totalCredit / 100).toFixed(2)],
    ]);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {data.balanced ? <Badge2 tone="green">balanced — debits equal credits</Badge2> : <Badge2 tone="rose">out of balance</Badge2>}
        </div>
        <Button variant="outline" onClick={exportCsv}><Download className="h-4 w-4" />Export CSV</Button>
      </div>
      <div className="border rounded-lg overflow-auto max-h-[65vh]">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 sticky top-0 z-10">
            <tr>
              <th className="text-left font-medium px-3 py-2.5">Code</th>
              <th className="text-left font-medium px-3 py-2.5">Account</th>
              <th className="text-left font-medium px-3 py-2.5 hidden sm:table-cell">Type</th>
              <th className="text-right font-medium px-3 py-2.5">Debit</th>
              <th className="text-right font-medium px-3 py-2.5">Credit</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="px-3 py-2 font-mono">{r.code}</td>
                <td className="px-3 py-2">{r.name}</td>
                <td className="px-3 py-2 hidden sm:table-cell"><Badge2 tone={TYPE_TONES[r.type] ?? 'slate'}>{r.type}</Badge2></td>
                <td className="px-3 py-2 text-right tabular-nums">{r.debit > 0 ? <Money minor={r.debit} /> : <span className="text-muted-foreground">—</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.credit > 0 ? <Money minor={r.credit} /> : <span className="text-muted-foreground">—</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 bg-muted/40 sticky bottom-0">
            <tr>
              <td className="px-3 py-2.5 font-semibold" colSpan={3}>Totals</td>
              <td className="px-3 py-2.5 text-right font-semibold tabular-nums"><Money minor={data.totalDebit} /></td>
              <td className="px-3 py-2.5 text-right font-semibold tabular-nums"><Money minor={data.totalCredit} /></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function ProfitLossReport() {
  const { org } = useApp();
  const [from, setFrom] = useState(monthStartStr());
  const [to, setTo] = useState(todayStr());
  const [data, setData] = useState<PLData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiGet<PLData>(`/api/accounting/reports${qs({ type: 'profit_loss', from, to })}`));
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <PrintStyles />
      <div className="flex flex-col sm:flex-row sm:items-end gap-2 mb-3">
        <Field label="From">
          <Input type="date" className="bg-background" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <Input type="date" className="bg-background" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Button variant="outline" className="sm:ml-auto" onClick={() => window.print()} disabled={!data}>
          <Printer className="h-4 w-4" /> Print
        </Button>
      </div>

      {loading ? (
        <Loading rows={8} />
      ) : !data ? (
        <EmptyState title="Report unavailable" description="Could not load the profit &amp; loss statement." />
      ) : (
        <div id="pl-print" className="rounded-lg border bg-white p-4 sm:p-6">
          <div className="text-center mb-4">
            <p className="font-semibold">{org?.name ?? 'Repent Enterprise'}</p>
            <p className="text-sm">Profit &amp; Loss Statement</p>
            <p className="text-xs text-muted-foreground">{formatDate(data.from, false)} — {formatDate(data.to, false)}</p>
          </div>

          <div className="space-y-1">
            <p className="font-medium text-sm uppercase tracking-wide text-muted-foreground">Revenue</p>
            {data.revenue.length === 0 && <p className="text-sm text-muted-foreground py-1">No revenue recorded in this period.</p>}
            {data.revenue.map((r) => (
              <div key={r.id} className="flex justify-between text-sm py-1 border-b border-dashed">
                <span><span className="font-mono text-xs text-muted-foreground mr-1.5">{r.code}</span>{r.name}</span>
                <span className="tabular-nums"><Money minor={r.amount} /></span>
              </div>
            ))}
            <div className="flex justify-between text-sm font-semibold py-1.5">
              <span>Total Revenue</span>
              <span className="tabular-nums"><Money minor={data.totalRevenue} /></span>
            </div>
          </div>

          <div className="space-y-1 mt-4">
            <p className="font-medium text-sm uppercase tracking-wide text-muted-foreground">Expenses</p>
            {data.expenses.length === 0 && <p className="text-sm text-muted-foreground py-1">No expenses recorded in this period.</p>}
            {data.expenses.map((r) => (
              <div key={r.id} className="flex justify-between text-sm py-1 border-b border-dashed">
                <span><span className="font-mono text-xs text-muted-foreground mr-1.5">{r.code}</span>{r.name}</span>
                <span className="tabular-nums"><Money minor={r.amount} /></span>
              </div>
            ))}
            <div className="flex justify-between text-sm font-semibold py-1.5">
              <span>Total Expenses</span>
              <span className="tabular-nums"><Money minor={data.totalExpenses} /></span>
            </div>
          </div>

          <div className="mt-4 rounded-md bg-muted/50 p-3 space-y-1">
            <div className="flex justify-between text-sm">
              <span>Gross Profit (after COGS 5000)</span>
              <span className={`tabular-nums font-medium ${data.grossProfit < 0 ? 'text-rose-600' : ''}`}><Money minor={data.grossProfit} /></span>
            </div>
            <div className="flex justify-between text-base font-semibold">
              <span>Net Profit</span>
              <span className={`tabular-nums ${data.netProfit < 0 ? 'text-rose-600' : 'text-emerald-700'}`}><Money minor={data.netProfit} /></span>
            </div>
            <p className="text-xs text-muted-foreground">{data.note}</p>
          </div>
          <p className="text-[10px] text-muted-foreground text-center mt-4">Developed and Powered by KINGSTECH PLC</p>
        </div>
      )}
    </div>
  );
}

function GeneralLedgerReport({ accounts }: { accounts: AccountRow[] }) {
  const [accountId, setAccountId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<GLData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!accountId && accounts.length > 0) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    try {
      setData(await apiGet<GLData>(`/api/accounting/reports${qs({ type: 'general_ledger', accountId, from: from || undefined, to: to || undefined })}`));
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [accountId, from, to]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <Select value={accountId} onValueChange={setAccountId}>
          <SelectTrigger className="w-full sm:w-[260px] bg-background" aria-label="Account"><SelectValue placeholder="Select an account" /></SelectTrigger>
          <SelectContent>
            {accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.code} — {a.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="date" className="bg-background w-full sm:w-auto" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input type="date" className="bg-background w-full sm:w-auto" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>

      {loading ? (
        <Loading rows={8} />
      ) : !data ? (
        <EmptyState title="No ledger" description="Select an account to view its general ledger." />
      ) : (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <p className="font-medium">{data.account.code} — {data.account.name} <Badge2 tone={TYPE_TONES[data.account.type] ?? 'slate'}>{data.account.type}</Badge2></p>
            <p className="text-sm text-muted-foreground">
              Opening <Money minor={data.openingBalance} className={`font-medium ${data.openingBalance < 0 ? 'text-rose-600' : ''}`} />
              {' · '}Closing <Money minor={data.closingBalance} className={`font-medium ${data.closingBalance < 0 ? 'text-rose-600' : ''}`} />
            </p>
          </div>
          <div className="border rounded-lg overflow-auto max-h-[60vh]">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 sticky top-0 z-10">
                <tr>
                  <th className="text-left font-medium px-3 py-2.5">Date</th>
                  <th className="text-left font-medium px-3 py-2.5">Memo</th>
                  <th className="text-left font-medium px-3 py-2.5 hidden md:table-cell">Ref</th>
                  <th className="text-right font-medium px-3 py-2.5">Debit</th>
                  <th className="text-right font-medium px-3 py-2.5">Credit</th>
                  <th className="text-right font-medium px-3 py-2.5">Balance</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.length === 0 && (
                  <tr className="border-t">
                    <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">No movement in this period.</td>
                  </tr>
                )}
                {data.rows.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{formatDate(r.entryDate, false)}</td>
                    <td className="px-3 py-2 min-w-0"><span className="block truncate max-w-[240px]">{r.memo}</span></td>
                    <td className="px-3 py-2 hidden md:table-cell text-muted-foreground">{r.refType ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.debit > 0 ? <Money minor={r.debit} /> : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.credit > 0 ? <Money minor={r.credit} /> : ''}</td>
                    <td className={`px-3 py-2 text-right tabular-nums font-medium ${r.balance < 0 ? 'text-rose-600' : ''}`}><Money minor={r.balance} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
