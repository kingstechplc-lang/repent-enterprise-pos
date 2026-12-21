'use client';
// Repent Enterprise — Purchase Credits (Task 61): the receivables command
// centre for customers who buy on credit FROM THE PHYSICAL SHOPS — retail POS
// credit and wholesale buyers share ONE ledger here. Developed and Powered by
// KINGSTECH PLC.
//
// The management system and its principles, in-product:
//   1. An admin (wholesale.credit.manage) approves each credit ACCOUNT — the
//      limit and terms. Nobody else can grant credit, at the till or here.
//   2. At the till, every single credit sale needs an ADMIN's own credentials
//      (re-verified server-side) — recorded forever on the approval ledger.
//   3. Every fulfilment is on the record: invoice (INV- series, due date),
//      sale receipt link, approval trail, and FIFO repayments with journals.
//   4. Overdue never hides: aging buckets (current / 1–30 / 31–60 / 61–90 /
//      90+ days late) and a red overdue column, so nothing slips.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  formatDate, Badge2, SearchInput, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { HandCoins, ShieldCheck, Plus, BookOpen, ReceiptText, Undo2 } from 'lucide-react';

// ---------- types ----------

type CreditAccountRow = {
  id: string; code: string; name: string; businessName: string | null; phone: string | null;
  type: string; creditLimit: number; creditTermsDays: number;
  outstanding: number; overdue: number; available: number; openInvoiceCount: number;
  lastPaymentAt: string | null;
};

type LedgerInvoice = {
  id: string; number: string; status: string; total: number; amountPaid: number; outstanding: number;
  issuedAt: string; dueDate: string | null; saleCode: string | null; wholesaleOrderCode: string | null;
};

type LedgerPayment = {
  id: string; amount: number; method: string; reference: string | null; notes: string | null;
  receivedAt: string; receiver: { name: string } | null;
  allocations: { amount: number; invoiceNumber: string }[];
};

type LedgerApproval = {
  id: string; amount: number; dueDate: string | null; note: string | null; createdAt: string;
  approverName: string; invoiceNumber: string | null; saleCode: string | null;
};

type Ledger = {
  customer: { id: string; code: string; name: string; phone: string | null; type: string; businessName: string | null; isActive: boolean };
  creditLimit: number; creditTermsDays: number; outstanding: number; available: number; overdue: number;
  aging: Record<'current' | 'd30' | 'd60' | 'd90' | 'd90plus', number>;
  openInvoices: LedgerInvoice[];
  payments: LedgerPayment[];
  approvals: LedgerApproval[];
};

type RepaymentRow = {
  id: string; amount: number; method: string; reference: string | null; receivedAt: string;
  customer: { id: string; name: string; code: string; type: string };
  receivedByName: string | null;
  allocations: { amount: number; invoiceNumber: string }[];
};

type PickerCustomer = { id: string; name: string; code: string; phone: string | null; businessName: string | null; type: string };

const AGING_LABELS: Record<Ledger['aging'] extends never ? never : keyof Ledger['aging'], string> = {
  current: 'Not yet due',
  d30: '1–30 days late',
  d60: '31–60 days late',
  d90: '61–90 days late',
  d90plus: '90+ days late',
};

const INVOICE_STATUS_LABEL: Record<string, string> = {
  UNPAID: 'Unpaid',
  PARTIALLY_PAID: 'Partly paid',
  PAID: 'Paid',
  VOID: 'Void',
};

export default function PurchaseCreditsModule() {
  const { user } = useApp();
  const { toast } = useToast();
  // Only an admin with the credit permission can give/change credit approval.
  const canApproveCredit = can(user, 'wholesale.credit.manage');
  const canRecordRepayment = can(user, 'wholesale.invoices.manage');

  const list = useList<CreditAccountRow>('/api/credits/customers');
  const repayments = useList<RepaymentRow>('/api/credits/payments');
  const [tab, setTab] = useState<'accounts' | 'repayments' | 'principles'>('accounts');

  // ---- ledger detail dialog ----
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const openLedger = useCallback(async (id: string) => {
    setLedgerLoading(true);
    setLedger(null);
    try {
      setLedger(await apiGet<Ledger>(`/api/credits/customers/${id}`));
    } catch (err) {
      toast({ title: 'Could not load the credit account', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setLedgerLoading(false);
    }
  }, [toast]);

  // ---- set credit terms (the admin approval of the account) ----
  const [termsOpen, setTermsOpen] = useState(false);
  const [termsLimit, setTermsLimit] = useState(0);
  const [termsDays, setTermsDays] = useState(30);
  const [termsNote, setTermsNote] = useState('');
  const [termsSaving, setTermsSaving] = useState(false);

  const openTerms = (l: Ledger) => {
    setTermsLimit(l.creditLimit);
    setTermsDays(l.creditTermsDays);
    setTermsNote('');
    setTermsOpen(true);
  };

  const submitTerms = async () => {
    if (!ledger) return;
    if (termsLimit < 0 || termsDays < 0) {
      toast({ title: 'Positive numbers only', description: 'The limit and terms days cannot be negative.', variant: 'destructive' });
      return;
    }
    setTermsSaving(true);
    try {
      const res = await apiPatch<{ message: string }>(`/api/credits/customers/${ledger.customer.id}`, {
        creditLimit: termsLimit,
        creditTermsDays: termsDays,
        note: termsNote.trim() || null,
      });
      toast({ title: termsLimit === 0 ? 'Credit account closed' : 'Credit account approved', description: res.message });
      setTermsOpen(false);
      void openLedger(ledger.customer.id);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not save the credit terms', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setTermsSaving(false);
    }
  };

  // ---- record repayment ----
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('CASH');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [paying, setPaying] = useState(false);

  const openPayment = (l: Ledger) => {
    setPayAmount(l.outstanding);
    setPayMethod('CASH');
    setPayRef('');
    setPayNotes('');
    setPayOpen(true);
  };

  const submitPayment = async () => {
    if (!ledger) return;
    if (payAmount <= 0) {
      toast({ title: 'Amount required', description: 'Enter the amount the customer is repaying.', variant: 'destructive' });
      return;
    }
    setPaying(true);
    try {
      const res = await apiPost<{ message: string; invoicesSettled: string[] }>('/api/credits/payments', {
        customerId: ledger.customer.id,
        amount: payAmount,
        method: payMethod,
        reference: payRef.trim() || null,
        notes: payNotes.trim() || null,
      });
      toast({ title: 'Repayment recorded', description: res.message });
      setPayOpen(false);
      void openLedger(ledger.customer.id);
      list.refresh();
      if (tab === 'repayments') repayments.refresh();
    } catch (err) {
      toast({ title: 'Could not record the repayment', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setPaying(false);
    }
  };

  // ---- give credit to a customer (admin): find any customer, open their ledger ----
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerResults, setPickerResults] = useState<PickerCustomer[]>([]);
  const [pickerBusy, setPickerBusy] = useState(false);

  useEffect(() => {
    if (!pickerOpen) return;
    if (pickerQuery.trim().length < 2) { setPickerResults([]); return; }
    const t = setTimeout(async () => {
      setPickerBusy(true);
      try {
        const res = await apiGet<{ items: PickerCustomer[] }>(`/api/customers?pageSize=8&q=${encodeURIComponent(pickerQuery)}`);
        setPickerResults(res.items);
      } catch {
        setPickerResults([]);
      } finally {
        setPickerBusy(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [pickerQuery, pickerOpen]);

  // ---- aggregates for the KPI row ----
  const totals = list.items.reduce(
    (acc, c) => ({
      outstanding: acc.outstanding + c.outstanding,
      overdue: acc.overdue + c.overdue,
      accounts: acc.accounts + 1,
      openInvoices: acc.openInvoices + c.openInvoiceCount,
    }),
    { outstanding: 0, overdue: 0, accounts: 0, openInvoices: 0 }
  );

  const columns: Column<CreditAccountRow>[] = [
    {
      key: 'name', header: 'Customer',
      render: (c) => (
        <div className="min-w-0">
          <p className="font-medium truncate">{c.businessName || c.name}</p>
          <p className="text-xs text-muted-foreground">
            {c.code} · {c.type === 'WHOLESALE' ? 'Wholesale' : 'Retail'}
            {c.creditLimit > 0 ? ' · credit account' : ' · owes only'}
          </p>
        </div>
      ),
    },
    { key: 'phone', header: 'Phone', className: 'hidden lg:table-cell', render: (c) => <span className="text-muted-foreground">{c.phone ?? '—'}</span> },
    { key: 'limit', header: 'Limit', className: 'text-right hidden sm:table-cell', render: (c) => c.creditLimit > 0 ? <Money minor={c.creditLimit} /> : <span className="text-muted-foreground">—</span> },
    { key: 'terms', header: 'Terms', className: 'hidden xl:table-cell', render: (c) => <span className="text-muted-foreground">{c.creditTermsDays > 0 ? `${c.creditTermsDays} days` : '30 days'}</span> },
    {
      key: 'outstanding', header: 'Outstanding', className: 'text-right',
      render: (c) => (
        <span className={`tabular-nums font-semibold ${c.outstanding > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}>
          <Money minor={c.outstanding} />
        </span>
      ),
    },
    {
      key: 'overdue', header: 'Overdue', className: 'text-right',
      render: (c) => c.overdue > 0
        ? <Badge2 tone="rose"><Money minor={c.overdue} /></Badge2>
        : <span className="text-muted-foreground">—</span>,
    },
    { key: 'lastPayment', header: 'Last repayment', className: 'hidden md:table-cell', render: (c) => <span className="text-muted-foreground">{c.lastPaymentAt ? formatDate(c.lastPaymentAt) : '—'}</span> },
  ];

  return (
    <div>
      <PageHeader
        title="Purchase Credits"
        description="Credit accounts for the physical shops — admin-approved, per-sale approved, every fulfilment on the record."
        actions={canApproveCredit && (
          <Button onClick={() => { setPickerQuery(''); setPickerResults([]); setPickerOpen(true); }} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> Give credit approval
          </Button>
        )}
      />

      {/* KPI row — the receivables position at a glance */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <Card className="border-0 shadow-sm bg-rose-50/60">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-rose-900/70">Total outstanding</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-rose-700"><Money minor={totals.outstanding} /></p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm bg-amber-50/60">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-amber-900/70">Overdue</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-amber-700"><Money minor={totals.overdue} /></p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm bg-card">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Open invoices</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{totals.openInvoices}</p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm bg-card">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Credit customers</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{totals.accounts}</p>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Purchase credits views">
        {([
          ['accounts', 'Credit accounts', <HandCoins key="i" className="h-3.5 w-3.5" />],
          ['repayments', 'Repayments', <Undo2 key="i" className="h-3.5 w-3.5" />],
          ['principles', 'How it works', <BookOpen key="i" className="h-3.5 w-3.5" />],
        ] as const).map(([key, label, icon]) => (
          <button
            key={key} type="button" role="tab" aria-selected={tab === key}
            onClick={() => {
              setTab(key);
              if (key === 'repayments') repayments.refresh();
            }}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === key ? 'bg-emerald-700 text-white' : 'bg-muted text-muted-foreground hover:bg-muted/70'
            }`}
          >
            {icon}{label}
          </button>
        ))}
      </div>

      {tab === 'accounts' && (
        <>
          <div className="mb-3">
            <SearchInput value={list.q} onChange={list.setQ} placeholder="Search customers by name, phone, code or business…" />
          </div>
          <DataTable
            columns={columns}
            rows={list.items} pagination={list.pagination} loading={list.loading}
            onRowClick={(c) => void openLedger(c.id)}
            empty={
              <EmptyState
                title="No credit accounts yet"
                description="Customers with an admin-approved credit limit — or any money still owed — appear here. Cashiers cannot grant credit; only an admin approves it."
                action={canApproveCredit && (
                  <Button onClick={() => { setPickerQuery(''); setPickerResults([]); setPickerOpen(true); }} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                    <Plus className="h-4 w-4 mr-1" /> Give credit approval
                  </Button>
                )}
              />
            }
          />
        </>
      )}

      {tab === 'repayments' && (
        <DataTable
          columns={[
            {
              key: 'customer', header: 'Customer',
              render: (p: RepaymentRow) => (
                <div className="min-w-0">
                  <p className="font-medium truncate">{p.customer.name}</p>
                  <p className="text-xs text-muted-foreground">{p.customer.code}{p.customer.type === 'WHOLESALE' ? ' · wholesale' : ' · retail'}</p>
                </div>
              ),
            },
            { key: 'amount', header: 'Repaid', className: 'text-right', render: (p: RepaymentRow) => <span className="tabular-nums font-semibold text-emerald-700"><Money minor={p.amount} /></span> },
            { key: 'method', header: 'Method', render: (p: RepaymentRow) => <StatusBadge status={p.method} /> },
            { key: 'allocations', header: 'Applied to', className: 'hidden md:table-cell', render: (p: RepaymentRow) => <span className="text-muted-foreground">{p.allocations.map((a) => `${a.invoiceNumber} (${(a.amount / 100).toFixed(2)})`).join(', ') || '—'}</span> },
            { key: 'receivedAt', header: 'Received', className: 'hidden sm:table-cell', render: (p: RepaymentRow) => <span className="text-muted-foreground">{formatDate(p.receivedAt)}</span> },
            { key: 'by', header: 'By', className: 'hidden xl:table-cell', render: (p: RepaymentRow) => <span className="text-muted-foreground">{p.receivedByName ?? '—'}</span> },
          ]}
          rows={repayments.items} pagination={repayments.pagination} loading={repayments.loading}
          empty={<EmptyState title="No repayments yet" description="When a credit customer pays back — in the shop, by transfer or momo — record it from their credit account. Oldest invoices settle first." />}
        />
      )}

      {tab === 'principles' && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="shadow-sm">
            <CardContent className="p-5 space-y-3">
              <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-emerald-700" /> Only admin gives approval on credits</p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                A credit account exists only when an admin (the <em>wholesale.credit.manage</em> permission) sets a
                customer&apos;s limit here. At the till, the cashier picks &ldquo;Sell on credit&rdquo; and an admin unlocks
                that specific sale with their own email and password — re-verified by the server on every sale, and
                recorded on the approval ledger with their name. Cashiers never hold credit power.
              </p>
            </CardContent>
          </Card>
          <Card className="shadow-sm">
            <CardContent className="p-5 space-y-3">
              <p className="flex items-center gap-2 font-semibold"><ReceiptText className="h-4 w-4 text-emerald-700" /> Every fulfilment is on the record</p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                A credit sale raises an invoice in the same INV- series as wholesale — with the agreed due date, the sale
                receipt code, the approver&apos;s name and any note. The customer&apos;s printed receipt shows the balance
                due and the repayment date. Accounting posts the credit to Accounts Receivable automatically.
              </p>
            </CardContent>
          </Card>
          <Card className="shadow-sm">
            <CardContent className="p-5 space-y-3">
              <p className="flex items-center gap-2 font-semibold"><Undo2 className="h-4 w-4 text-emerald-700" /> Repayments settle oldest invoices first</p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Money a customer pays back is booked as one payment and allocated FIFO across their open invoices —
                oldest first, the classic receivables principle. Partial repayments keep the tail open; the AR journal
                clears as each amount lands.
              </p>
            </CardContent>
          </Card>
          <Card className="shadow-sm">
            <CardContent className="p-5 space-y-3">
              <p className="flex items-center gap-2 font-semibold"><BookOpen className="h-4 w-4 text-emerald-700" /> Overdue never hides</p>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Each account carries aging buckets — not yet due, 1–30, 31–60, 61–90 and 90+ days late — plus a red
                overdue total in the table and the KPI row, so a slow payer can never slip through. Available credit is
                always limit minus everything already owed.
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ---- give credit approval: pick any customer (admin) ---- */}
      <FormDialog
        open={pickerOpen} onOpenChange={setPickerOpen}
        title="Give credit approval"
        description="Find the customer, then set their credit limit and terms. Only admins with the credit permission can do this."
        footer={
          <div className="flex justify-end w-full">
            <Button variant="outline" onClick={() => setPickerOpen(false)}>Close</Button>
          </div>
        }
      >
        <div className="space-y-3">
          <SearchInput value={pickerQuery} onChange={setPickerQuery} placeholder="Search every customer by name, phone or code…" />
          {pickerBusy && <p className="text-xs text-muted-foreground">Searching…</p>}
          {pickerResults.length > 0 ? (
            <ul className="divide-y rounded-lg border max-h-72 overflow-y-auto">
              {pickerResults.map((c) => (
                <li key={c.id}>
                  <button
                    type="button" className="w-full text-left px-3 py-2.5 text-sm hover:bg-muted/60"
                    onClick={() => { setPickerOpen(false); void openLedger(c.id); }}
                  >
                    <span className="font-medium">{c.businessName || c.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{c.code}{c.phone ? ` · ${c.phone}` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            pickerQuery.trim().length >= 2 && !pickerBusy && (
              <p className="text-xs text-muted-foreground">No customer matches — check the Customers module first.</p>
            )
          )}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Setting a limit above zero IS the credit approval: the till can then sell to this customer on credit within
            that limit, and every single credit sale still needs an admin&apos;s credentials at the point of sale.
          </p>
        </div>
      </FormDialog>

      {/* ---- the credit account ledger ---- */}
      <FormDialog
        open={!!ledger || ledgerLoading} onOpenChange={(o) => { if (!o) setLedger(null); }}
        wide
        title={ledger ? `${ledger.customer.businessName || ledger.customer.name} — credit account` : 'Loading…'}
        description={ledger ? `${ledger.customer.code}${ledger.customer.phone ? ` · ${ledger.customer.phone}` : ''} · ${ledger.customer.type === 'WHOLESALE' ? 'wholesale buyer' : 'retail customer'}` : undefined}
        footer={
          ledger && (
            <div className="flex flex-wrap gap-2 justify-end w-full">
              <Button variant="outline" onClick={() => setLedger(null)}>Close</Button>
              {canRecordRepayment && ledger.outstanding > 0 && (
                <Button variant="outline" onClick={() => openPayment(ledger)} className="border-emerald-300 text-emerald-800 hover:bg-emerald-50">
                  <Undo2 className="h-4 w-4 mr-1" /> Record repayment
                </Button>
              )}
              {canApproveCredit && (
                <Button onClick={() => openTerms(ledger)} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                  <HandCoins className="h-4 w-4 mr-1" /> {ledger.creditLimit > 0 ? 'Change credit terms' : 'Approve credit account'}
                </Button>
              )}
            </div>
          )
        }
      >
        {ledgerLoading && <p className="text-sm text-muted-foreground py-6 text-center">Loading the ledger…</p>}
        {ledger && (
          <div className="space-y-5">
            {/* position summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-lg border bg-muted/40 p-2.5">
                <p className="text-[11px] text-muted-foreground">Limit</p>
                <p className="font-semibold tabular-nums">{ledger.creditLimit > 0 ? <Money minor={ledger.creditLimit} /> : 'No account'}</p>
              </div>
              <div className="rounded-lg border bg-rose-50/70 p-2.5">
                <p className="text-[11px] text-rose-900/70">Outstanding</p>
                <p className="font-semibold tabular-nums text-rose-700"><Money minor={ledger.outstanding} /></p>
              </div>
              <div className="rounded-lg border bg-emerald-50/70 p-2.5">
                <p className="text-[11px] text-emerald-900/70">Available</p>
                <p className="font-semibold tabular-nums text-emerald-700"><Money minor={ledger.available} /></p>
              </div>
              <div className={`rounded-lg border p-2.5 ${ledger.overdue > 0 ? 'bg-amber-50/70' : 'bg-muted/40'}`}>
                <p className="text-[11px] text-muted-foreground">Overdue</p>
                <p className={`font-semibold tabular-nums ${ledger.overdue > 0 ? 'text-amber-700' : ''}`}><Money minor={ledger.overdue} /></p>
              </div>
            </div>

            {/* aging */}
            {ledger.outstanding > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(AGING_LABELS) as (keyof Ledger['aging'])[]).map((k) => (
                  <span key={k} className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${ledger.aging[k] > 0 ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 bg-muted/40 text-muted-foreground'}`}>
                    {AGING_LABELS[k]}: <span className="tabular-nums font-semibold">{(ledger.aging[k] / 100).toFixed(2)}</span>
                  </span>
                ))}
              </div>
            )}

            {/* open invoices */}
            <div>
              <p className="text-sm font-semibold mb-2">Open invoices ({ledger.openInvoices.length})</p>
              {ledger.openInvoices.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nothing outstanding — this account is clear.</p>
              ) : (
                <ul className="divide-y rounded-lg border max-h-64 overflow-y-auto">
                  {ledger.openInvoices.map((inv) => {
                    const overdueDays = inv.dueDate ? Math.floor((Date.now() - new Date(inv.dueDate).getTime()) / 86_400_000) : 0;
                    const isOverdue = overdueDays > 0;
                    return (
                      <li key={inv.id} className="px-3 py-2.5 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-medium tabular-nums">{inv.number}</p>
                          <p className="tabular-nums font-semibold text-rose-700"><Money minor={inv.outstanding} /></p>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {inv.saleCode ? `POS sale ${inv.saleCode}` : inv.wholesaleOrderCode ? `Wholesale order ${inv.wholesaleOrderCode}` : 'Credit invoice'} ·{' '}
                          <span className="tabular-nums"><Money minor={inv.total} /></span> · paid <span className="tabular-nums"><Money minor={inv.amountPaid} /></span> ·{' '}
                          {inv.dueDate ? (isOverdue ? <span className="font-semibold text-amber-700">was due {formatDate(inv.dueDate, false)} — {overdueDays}d late</span> : <>due {formatDate(inv.dueDate, false)}</>) : 'no due date'}
                          {' · '}{INVOICE_STATUS_LABEL[inv.status] ?? inv.status}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* credit-sale approval audit trail */}
            <div>
              <p className="text-sm font-semibold mb-2">Credit sales approved at the till</p>
              {ledger.approvals.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No till credit sales yet{ledger.creditLimit > 0 ? ' — the limit is ready when the shop needs it.' : '.'}</p>
              ) : (
                <ul className="divide-y rounded-lg border max-h-56 overflow-y-auto">
                  {ledger.approvals.map((a) => (
                    <li key={a.id} className="px-3 py-2.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium">
                          <span className="tabular-nums"><Money minor={a.amount} /></span> on credit
                          {a.invoiceNumber ? <span className="ml-1.5 text-xs text-muted-foreground">({a.invoiceNumber})</span> : null}
                        </p>
                        <p className="text-xs text-muted-foreground">{formatDate(a.createdAt)}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Approved by {a.approverName}{a.saleCode ? ` · sale ${a.saleCode}` : ''}
                        {a.dueDate ? ` · due ${formatDate(a.dueDate, false)}` : ''}
                      </p>
                      {a.note && <p className="text-xs italic text-muted-foreground">“{a.note}”</p>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* repayment history */}
            <div>
              <p className="text-sm font-semibold mb-2">Repayments</p>
              {ledger.payments.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No repayments recorded yet.</p>
              ) : (
                <ul className="divide-y rounded-lg border max-h-56 overflow-y-auto">
                  {ledger.payments.map((p) => (
                    <li key={p.id} className="px-3 py-2.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium text-emerald-700"><span className="tabular-nums"><Money minor={p.amount} /></span> · {p.method}</p>
                        <p className="text-xs text-muted-foreground">{formatDate(p.receivedAt)}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {p.allocations.map((a) => a.invoiceNumber).join(', ') || '—'}
                        {p.receiver ? ` · received by ${p.receiver.name}` : ''}
                        {p.reference ? ` · ref ${p.reference}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </FormDialog>

      {/* ---- set credit terms (admin approval of the account) ---- */}
      <FormDialog
        open={termsOpen} onOpenChange={setTermsOpen}
        title="Credit terms — admin approval"
        description={ledger ? `${ledger.customer.businessName || ledger.customer.name} (${ledger.customer.code}). Setting a limit above zero is the approval that this customer may buy on credit at the till.` : undefined}
        icon={<ShieldCheck className="h-5 w-5" />}
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setTermsOpen(false)} disabled={termsSaving}>Cancel</Button>
            <Button onClick={submitTerms} disabled={termsSaving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {termsSaving ? 'Saving…' : 'Save credit terms'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Credit limit (GH₵)" hint="0 closes the credit account — the till can no longer sell to them on credit.">
            <MoneyInput value={termsLimit} onChange={setTermsLimit} />
          </Field>
          <Field label="Repayment terms (days)" hint="How long until a credit sale falls due. 0 keeps the 30-day default.">
            <Input
              type="number" min={0} max={120} value={termsDays}
              onChange={(e) => setTermsDays(Math.max(0, Math.min(120, parseInt(e.target.value || '0', 10) || 0)))}
            />
          </Field>
          <Field label="Note (optional)" hint="Why the limit fits — e.g. a regular wholesale buyer, settled twice before.">
            <Textarea value={termsNote} onChange={(e) => setTermsNote(e.target.value)} rows={2} maxLength={300} placeholder="e.g. Trusted regular — repays every Friday" />
          </Field>
          {ledger && termsLimit > 0 && (
            <p className="text-xs text-muted-foreground">
              They currently owe <span className="tabular-nums font-medium text-rose-700"><Money minor={ledger.outstanding} /></span> —
              the till can put another <span className="tabular-nums font-medium text-emerald-700"><Money minor={Math.max(0, termsLimit - ledger.outstanding)} /></span> on credit within the new limit.
            </p>
          )}
        </div>
      </FormDialog>

      {/* ---- record repayment ---- */}
      <FormDialog
        open={payOpen} onOpenChange={setPayOpen}
        title="Record a repayment"
        description={ledger ? `${ledger.customer.businessName || ledger.customer.name} pays back GH₵ ${(Math.max(0, ledger.outstanding) / 100).toFixed(2)} outstanding. The money settles their oldest open invoices first (FIFO).` : undefined}
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setPayOpen(false)} disabled={paying}>Cancel</Button>
            <Button onClick={submitPayment} disabled={paying} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {paying ? 'Recording…' : 'Record repayment'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Amount received (GH₵)" required>
            <MoneyInput value={payAmount} onChange={setPayAmount} />
          </Field>
          <Field label="Method">
            <Select value={payMethod} onValueChange={setPayMethod}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="CASH">Cash</SelectItem>
                <SelectItem value="MOMO">Mobile Money</SelectItem>
                <SelectItem value="BANK">Bank transfer</SelectItem>
                <SelectItem value="CARD">Card</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Reference (optional)">
            <Input value={payRef} onChange={(e) => setPayRef(e.target.value)} maxLength={120} placeholder="e.g. momo transaction ID" />
          </Field>
          <Field label="Notes (optional)">
            <Textarea value={payNotes} onChange={(e) => setPayNotes(e.target.value)} rows={2} maxLength={300} placeholder="e.g. part payment — balance Friday" />
          </Field>
          {ledger && payAmount > ledger.outstanding && (
            <p className="text-xs text-rose-600">That is more than they owe — record the exact amount coming in, or settle the difference in person first.</p>
          )}
        </div>
      </FormDialog>
    </div>
  );
}
