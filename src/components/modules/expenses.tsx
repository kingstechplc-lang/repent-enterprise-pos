'use client';
// Repent Enterprise — expenses module: submit, approve, reject and pay expenses
// with month summary cards and a status-filtered register.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  ConfirmDialog, formatDate, Badge2, SearchInput, PaginationBar, StatCard, formatMoney, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { Wallet, Plus, Check, X, Banknote, Tags, ReceiptText } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type ExpenseRow = {
  id: string; date: string; description: string;
  categoryId: string; categoryName: string;
  branchId: string | null; branchName: string | null;
  amount: number; payee: string | null; method: string; reference: string | null;
  note: string | null; status: string;
  submittedById: string | null; submittedBy: string | null;
  approvedBy: string | null; approvedAt: string | null; paidAt: string | null;
};

type CategoryOpt = { id: string; name: string; accountCode: string | null; accountName: string | null; expenseCount: number };
type BranchOpt = { id: string; code: string; name: string };
type AccountOpt = { id: string; code: string; name: string; type: string };
type MonthSummary = { totals: Record<string, number>; counts: Record<string, number> };

const EXPENSE_METHODS = ['CASH', 'BANK', 'MOMO'] as const;

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

// =====================================================================
// Module
// =====================================================================

export default function ExpensesModule() {
  const { user, branches } = useApp();
  const canManage = can(user, 'expenses.manage');
  const canApprove = can(user, 'expenses.approve');
  const orgWide = !user?.branchId;
  const { toast } = useToast();

  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryId, setCategoryId] = useState('all');
  const [branchId, setBranchId] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const list = useList<ExpenseRow>('/api/expenses', {
    status: statusFilter === 'all' ? undefined : statusFilter,
    categoryId: categoryId === 'all' ? undefined : categoryId,
    branchId: branchId === 'all' ? undefined : branchId,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  // ---- option loaders ----
  const [categories, setCategories] = useState<CategoryOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [accountsAvailable, setAccountsAvailable] = useState(true);
  useEffect(() => {
    let cancel = false;
    apiGet<{ items: CategoryOpt[] }>('/api/expenses/categories')
      .then((d) => { if (!cancel) setCategories(d.items ?? []); })
      .catch(() => { if (!cancel) setCategories([]); });
    return () => { cancel = true; };
  }, [refreshKey]);
  useEffect(() => {
    apiGet<{ items: AccountOpt[] }>('/api/accounting/accounts')
      .then((d) => setAccounts((d.items ?? []).filter((a) => a.type === 'EXPENSE')))
      .catch(() => setAccountsAvailable(false));
  }, []);

  // ---- month summary (drives the cards; refreshes with the register) ----
  const [summary, setSummary] = useState<MonthSummary | null>(null);
  useEffect(() => {
    let cancel = false;
    apiGet<{ items: unknown[]; monthSummary: MonthSummary }>(`/api/expenses${qs({ page: 1, pageSize: 1 })}`)
      .then((d) => { if (!cancel) setSummary(d.monthSummary ?? null); })
      .catch(() => { if (!cancel) setSummary(null); });
    return () => { cancel = true; };
  }, [refreshKey]);

  const refreshAll = useCallback(() => {
    setRefreshKey((k) => k + 1);
    list.refresh();
  }, [list]);

  // ---- dialogs ----
  const [createOpen, setCreateOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<ExpenseRow | null>(null);
  const [approveTarget, setApproveTarget] = useState<ExpenseRow | null>(null);
  const [payTarget, setPayTarget] = useState<ExpenseRow | null>(null);

  const act = useCallback(
    async (row: ExpenseRow, action: 'approve' | 'pay', body?: Record<string, unknown>) => {
      try {
        const d = await apiPatch<{ id: string; status: string }>(`/api/expenses/${row.id}`, { action, ...body });
        toast({ title: `Expense ${action === 'approve' ? 'approved' : 'paid'}`, description: `${row.description} → ${d.status}` });
        refreshAll();
      } catch (err) {
        toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
      }
    },
    [refreshAll, toast]
  );

  const mayDecide = useCallback(
    (row: ExpenseRow) => canApprove && (!!user?.isSuperAdmin || row.submittedById !== user?.id),
    [canApprove, user]
  );

  const columns: Column<ExpenseRow>[] = [
    { key: 'date', header: 'Date', render: (r) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(r.date, false)}</span> },
    {
      key: 'description',
      header: 'Description',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium truncate max-w-[220px]">{r.description}</p>
          <p className="text-xs text-muted-foreground">
            by {r.submittedBy ?? '—'}{r.reference ? ` · ref ${r.reference}` : ''}
          </p>
        </div>
      ),
    },
    { key: 'category', header: 'Category', className: 'hidden md:table-cell', render: (r) => <span className="truncate">{r.categoryName}</span> },
    { key: 'branch', header: 'Branch', className: 'hidden lg:table-cell', render: (r) => <span className="text-muted-foreground">{r.branchName ?? 'Org-wide'}</span> },
    { key: 'payee', header: 'Payee', className: 'hidden xl:table-cell', render: (r) => <span className="text-muted-foreground">{r.payee ?? '—'}</span> },
    { key: 'amount', header: 'Amount', className: 'text-right', render: (r) => <Money minor={r.amount} className="tabular-nums font-medium" /> },
    { key: 'method', header: 'Method', className: 'hidden sm:table-cell', render: (r) => <Badge2 tone={r.method === 'CASH' ? 'slate' : 'sky'}>{r.method}</Badge2> },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (r) => {
        if (!canApprove) return null;
        const buttons: React.ReactNode[] = [];
        if (r.status === 'SUBMITTED' && mayDecide(r)) {
          buttons.push(
            <Button key="a" variant="ghost" size="sm" className="text-emerald-700 hover:text-emerald-800" title="Approve" aria-label={`Approve ${r.description}`} onClick={(e) => { e.stopPropagation(); setApproveTarget(r); }}>
              <Check className="h-4 w-4" />
            </Button>,
            <Button key="r" variant="ghost" size="sm" className="text-rose-700 hover:text-rose-800" title="Reject" aria-label={`Reject ${r.description}`} onClick={(e) => { e.stopPropagation(); setRejectTarget(r); }}>
              <X className="h-4 w-4" />
            </Button>
          );
        }
        if (r.status === 'APPROVED' && mayDecide(r)) {
          buttons.push(
            <Button key="p" variant="ghost" size="sm" className="text-sky-700 hover:text-sky-800" title="Mark paid (posts journal)" aria-label={`Pay ${r.description}`} onClick={(e) => { e.stopPropagation(); setPayTarget(r); }}>
              <Banknote className="h-4 w-4" />
            </Button>
          );
        }
        return buttons.length > 0 ? <span className="inline-flex gap-0.5">{buttons}</span> : <span className="text-xs text-muted-foreground">{r.status === 'SUBMITTED' && !mayDecide(r) && r.submittedById === user?.id ? 'awaiting approver' : ''}</span>;
      },
    },
  ];

  const st = summary?.totals ?? {};

  return (
    <div>
      <PageHeader
        title="Expenses"
        description="Record branch and office expenses, route them through approval, and pay them — every payment posts a journal automatically."
        actions={
          <>
            {canManage && (
              <Button variant="outline" onClick={() => setCategoryOpen(true)}>
                <Tags className="h-4 w-4" /> New Category
              </Button>
            )}
            {canManage && (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" /> New Expense
              </Button>
            )}
          </>
        }
      />

      <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <StatCard title="Submitted (month)" value={<Money minor={st.SUBMITTED ?? 0} />} sub={`${summary?.counts.SUBMITTED ?? 0} awaiting approval`} icon={<ReceiptText className="h-5 w-5" />} tone="gold" />
        <StatCard title="Approved (month)" value={<Money minor={st.APPROVED ?? 0} />} sub={`${summary?.counts.APPROVED ?? 0} ready to pay`} icon={<Check className="h-5 w-5" />} tone="sky" />
        <StatCard title="Paid (month)" value={<Money minor={st.PAID ?? 0} />} sub={`${summary?.counts.PAID ?? 0} payments posted`} icon={<Wallet className="h-5 w-5" />} tone="green" />
        <StatCard title="Rejected (month)" value={<Money minor={st.REJECTED ?? 0} />} sub={`${summary?.counts.REJECTED ?? 0} declined`} icon={<X className="h-5 w-5" />} tone="rose" />
      </div>

      <Tabs value={statusFilter} onValueChange={(v) => { setStatusFilter(v); list.setPage(1); }} className="mb-3">
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="SUBMITTED">Submitted</TabsTrigger>
          <TabsTrigger value="APPROVED">Approved</TabsTrigger>
          <TabsTrigger value="PAID">Paid</TabsTrigger>
          <TabsTrigger value="REJECTED">Rejected</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={(v) => { list.setQ(v); list.setPage(1); }} placeholder="Search description or payee…" />
        </div>
        <Select value={categoryId} onValueChange={(v) => { setCategoryId(v); list.setPage(1); }}>
          <SelectTrigger className="w-full sm:w-[190px] bg-background" aria-label="Filter by category"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {orgWide && (
          <Select value={branchId} onValueChange={(v) => { setBranchId(v); list.setPage(1); }}>
            <SelectTrigger className="w-full sm:w-[170px] bg-background" aria-label="Filter by branch"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <div className="flex gap-2">
          <Input type="date" className="bg-background w-full sm:w-auto" aria-label="From date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); list.setPage(1); }} />
          <Input type="date" className="bg-background w-full sm:w-auto" aria-label="To date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); list.setPage(1); }} />
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        empty={<div className="text-sm text-muted-foreground py-8 text-center">No expenses match these filters yet.</div>}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      {canManage && (
        <CreateExpenseDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          categories={categories}
          branches={orgWide ? branches : []}
          forcedBranchName={!orgWide ? branches.find((b) => b.id === user?.branchId)?.name ?? null : null}
          onCreated={() => refreshAll()}
        />
      )}

      {canManage && (
        <CreateCategoryDialog
          open={categoryOpen}
          onOpenChange={setCategoryOpen}
          accounts={accounts}
          accountsAvailable={accountsAvailable}
          onCreated={() => refreshAll()}
        />
      )}

      <ConfirmDialog
        open={!!approveTarget}
        onOpenChange={(o) => !o && setApproveTarget(null)}
        title="Approve expense?"
        description={approveTarget ? `"${approveTarget.description}" — ${approveTarget.categoryName}, ${formatMoney(approveTarget.amount)} via ${approveTarget.method}. Approval enables payment.` : ''}
        confirmLabel="Approve"
        onConfirm={async () => {
          if (approveTarget) await act(approveTarget, 'approve');
        }}
      />

      <ConfirmDialog
        open={!!payTarget}
        onOpenChange={(o) => !o && setPayTarget(null)}
        title="Mark expense as paid?"
        description={payTarget ? `This posts the payment journal (Dr ${payTarget.categoryName} / Cr ${payTarget.method === 'CASH' ? 'cash' : payTarget.method.toLowerCase()}).` : ''}
        confirmLabel="Mark paid"
        onConfirm={async () => {
          if (payTarget) await act(payTarget, 'pay');
        }}
      />

      <RejectExpenseDialog
        target={rejectTarget}
        onClose={() => setRejectTarget(null)}
        onDone={() => refreshAll()}
      />
    </div>
  );
}

// =====================================================================
// Create expense dialog
// =====================================================================

function CreateExpenseDialog({
  open, onOpenChange, categories, branches, forcedBranchName, onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  categories: CategoryOpt[];
  branches: BranchOpt[];
  forcedBranchName: string | null;
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(todayStr());
  const [description, setDescription] = useState('');
  const [payee, setPayee] = useState('');
  const [method, setMethod] = useState<string>('CASH');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [branchId, setBranchId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCategoryId(categories[0]?.id ?? '');
      setAmount(0);
      setDate(todayStr());
      setDescription('');
      setPayee('');
      setMethod('CASH');
      setReference('');
      setNote('');
      setBranchId('');
    }
  }, [open, categories]);

  const submit = async () => {
    if (!categoryId) {
      toast({ title: 'Select a category', variant: 'destructive' });
      return;
    }
    if (amount <= 0) {
      toast({ title: 'Enter an amount greater than zero', variant: 'destructive' });
      return;
    }
    if (description.trim().length < 3) {
      toast({ title: 'Describe the expense (min 3 characters)', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPost('/api/expenses', {
        categoryId,
        amount,
        date,
        description: description.trim(),
        payee: payee.trim() || undefined,
        method,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
        branchId: branchId || null,
      });
      toast({ title: 'Expense submitted', description: 'It now awaits approval before payment.' });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: 'Could not submit expense', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Expense"
      description="Expenses start as SUBMITTED and must be approved by someone else before payment."
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit expense'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Category" required>
          <Select value={categoryId} onValueChange={setCategoryId}>
            <SelectTrigger className="bg-background" aria-label="Expense category"><SelectValue placeholder="Select a category" /></SelectTrigger>
            <SelectContent>
              {categories.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}{c.accountCode ? ` (${c.accountCode})` : ' (6900)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" required>
            <MoneyInput value={amount} onChange={setAmount} autoFocus />
          </Field>
          <Field label="Date" required>
            <Input type="date" className="bg-background" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label="Description" required>
          <Input className="bg-background" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Fuel for delivery van" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Payee">
            <Input className="bg-background" value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Who was paid" />
          </Field>
          <Field label="Payment method" required>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger className="bg-background" aria-label="Payment method"><SelectValue /></SelectTrigger>
              <SelectContent>
                {EXPENSE_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Reference">
            <Input className="bg-background" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Receipt / voucher no." />
          </Field>
          {branches.length > 0 ? (
            <Field label="Branch" hint="Leave as org-wide for head-office costs.">
              <Select value={branchId || 'org'} onValueChange={(v) => setBranchId(v === 'org' ? '' : v)}>
                <SelectTrigger className="bg-background" aria-label="Branch"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="org">Org-wide (no branch)</SelectItem>
                  {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <Field label="Branch">
              <Input disabled className="bg-background" value={forcedBranchName ?? 'Org-wide'} />
            </Field>
          )}
        </div>
        <Field label="Note">
          <Textarea className="bg-background" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional details" />
        </Field>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Create category dialog
// =====================================================================

function CreateCategoryDialog({
  open, onOpenChange, accounts, accountsAvailable, onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  accounts: AccountOpt[];
  accountsAvailable: boolean;
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [accountCode, setAccountCode] = useState('none');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setAccountCode('none');
    }
  }, [open]);

  const submit = async () => {
    if (name.trim().length < 2) {
      toast({ title: 'Enter a category name', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPost('/api/expenses/categories', {
        name: name.trim(),
        accountCode: accountCode === 'none' ? undefined : accountCode,
      });
      toast({ title: 'Category created', description: accountCode === 'none' ? 'Payments will post to 6900 Other Expenses.' : `Payments will post to account ${accountCode}.` });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: 'Could not create category', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Expense Category"
      description="Categories map payments to expense accounts in the journal."
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy} onClick={submit}>{busy ? 'Creating…' : 'Create category'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Name" required>
          <Input className="bg-background" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cleaning Supplies" />
        </Field>
        <Field
          label="Expense account"
          hint={accountsAvailable ? 'Unlinked categories post to 6900 Other Expenses.' : 'Account codes are unavailable (requires accounting.view) — this category will post to 6900 Other Expenses.'}
        >
          <Select value={accountCode} onValueChange={setAccountCode} disabled={!accountsAvailable}>
            <SelectTrigger className="bg-background" aria-label="Expense account"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not linked (6900 Other)</SelectItem>
              {accounts.map((a) => <SelectItem key={a.id} value={a.code}>{a.code} — {a.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Reject dialog (reason required)
// =====================================================================

function RejectExpenseDialog({ target, onClose, onDone }: { target: ExpenseRow | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (target) setReason('');
  }, [target]);

  const submit = async () => {
    if (!target) return;
    if (reason.trim().length < 4) {
      toast({ title: 'A rejection reason is required (min 4 characters)', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/expenses/${target.id}`, { action: 'reject', reason: reason.trim() });
      toast({ title: 'Expense rejected', description: target.description });
      onClose();
      onDone();
    } catch (err) {
      toast({ title: 'Could not reject expense', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!target}
      onOpenChange={(o) => !o && onClose()}
      title="Reject expense?"
      description={target ? `"${target.description}" — this cannot be undone, but a new expense can be filed.` : ''}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="destructive" disabled={busy} onClick={submit}>{busy ? 'Rejecting…' : 'Reject'}</Button>
        </>
      }
    >
      <Field label="Reason" required>
        <Textarea className="bg-background" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this expense being rejected?" />
      </Field>
    </FormDialog>
  );
}
