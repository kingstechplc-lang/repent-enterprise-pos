'use client';
// Repent Enterprise — wholesale customer accounts: directory with credit data,
// create/edit dialog (credit fields gated by wholesale.credit.manage), account
// detail with outstanding invoices and payment recording. Developed and Powered
// by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  formatDate, Badge2, SearchInput, PaginationBar, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Plus, HandCoins, Pencil, Building2 } from 'lucide-react';

// ---------- types ----------

type CustomerRow = {
  id: string; code: string; name: string; businessName: string | null; phone: string | null;
  email: string | null; address: string | null; taxId: string | null;
  creditLimit: number; creditTermsDays: number;
  priceListId: string | null; priceListName: string | null;
  salesRepId: string | null; salesRepName: string | null;
  wholesaleStatus: string; deliveryAddress: string | null; deliveryNotes: string | null;
  isActive: boolean; outstanding: number; createdAt: string;
};

type CustomerDetail = CustomerRow & {
  notes: string | null;
  invoices: { id: string; number: string; status: string; total: number; amountPaid: number; balance: number; dueDate: string | null; issuedAt: string; orderCode: string | null }[];
  payments: { id: string; amount: number; method: string; reference: string | null; receivedAt: string; receivedByName: string | null; allocations: { amount: number; invoiceNumber: string }[] }[];
};

type SalesRep = { id: string; name: string };
type PriceListOption = { id: string; name: string };

type FormState = {
  name: string; businessName: string; phone: string; email: string; address: string; taxId: string;
  priceListId: string; salesRepId: string; creditLimit: number; creditTermsDays: number;
  deliveryAddress: string; deliveryNotes: string; wholesaleStatus: string;
};

const EMPTY_FORM: FormState = {
  name: '', businessName: '', phone: '', email: '', address: '', taxId: '',
  priceListId: 'none', salesRepId: 'none', creditLimit: 0, creditTermsDays: 30,
  deliveryAddress: '', deliveryNotes: '', wholesaleStatus: 'ACTIVE',
};

export default function WholesaleCustomersModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'wholesale.customers.manage');
  const canManageCredit = can(user, 'wholesale.credit.manage');
  const canRecordPayment = can(user, 'wholesale.invoices.manage');

  const list = useList<CustomerRow>('/api/wholesale/customers');

  // ---- create / edit dialog ----
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [priceLists, setPriceLists] = useState<PriceListOption[]>([]);
  const [salesReps, setSalesReps] = useState<SalesRep[]>([]);

  useEffect(() => {
    if (!formOpen) return;
    (async () => {
      try {
        const [pls, cust] = await Promise.all([
          apiGet<{ items: PriceListOption[] }>('/api/wholesale/price-lists?pageSize=100'),
          apiGet<{ salesReps: SalesRep[] }>('/api/wholesale/customers?pageSize=1'),
        ]);
        setPriceLists(pls.items);
        setSalesReps(cust.salesReps ?? []);
      } catch (err) {
        toast({ title: 'Could not load form data', description: errorMessage(err), variant: 'destructive' });
      }
    })();
  }, [formOpen]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEdit = (c: CustomerRow) => {
    setEditing(c);
    setForm({
      name: c.name,
      businessName: c.businessName ?? '',
      phone: c.phone ?? '',
      email: c.email ?? '',
      address: c.address ?? '',
      taxId: c.taxId ?? '',
      priceListId: c.priceListId ?? 'none',
      salesRepId: c.salesRepId ?? 'none',
      creditLimit: c.creditLimit,
      creditTermsDays: c.creditTermsDays,
      deliveryAddress: c.deliveryAddress ?? '',
      deliveryNotes: c.deliveryNotes ?? '',
      wholesaleStatus: c.wholesaleStatus,
    });
    setFormOpen(true);
  };

  const submitForm = async () => {
    if (form.name.trim().length < 2) {
      toast({ title: 'Contact name required', description: 'Enter the account contact name.', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await apiPatch(`/api/wholesale/customers/${editing.id}`, {
          name: form.name.trim(),
          businessName: form.businessName.trim() || null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          address: form.address.trim() || null,
          taxId: form.taxId.trim() || null,
          priceListId: form.priceListId === 'none' ? null : form.priceListId,
          salesRepId: form.salesRepId === 'none' ? null : form.salesRepId,
          ...(canManageCredit ? { creditLimit: form.creditLimit, creditTermsDays: form.creditTermsDays } : {}),
          deliveryAddress: form.deliveryAddress.trim() || null,
          deliveryNotes: form.deliveryNotes.trim() || null,
          wholesaleStatus: form.wholesaleStatus,
        });
        toast({ title: 'Account updated', description: `${form.businessName || form.name} saved.` });
      } else {
        await apiPost('/api/wholesale/customers', {
          name: form.name.trim(),
          businessName: form.businessName.trim() || null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          address: form.address.trim() || null,
          taxId: form.taxId.trim() || null,
          priceListId: form.priceListId === 'none' ? null : form.priceListId,
          salesRepId: form.salesRepId === 'none' ? null : form.salesRepId,
          creditLimit: form.creditLimit,
          creditTermsDays: form.creditTermsDays,
          deliveryAddress: form.deliveryAddress.trim() || null,
          deliveryNotes: form.deliveryNotes.trim() || null,
        });
        toast({ title: 'Wholesale account created', description: `${form.businessName || form.name} can now receive quotations and orders.` });
      }
      setFormOpen(false);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not save account', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  // ---- detail dialog ----
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const openDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await apiGet<CustomerDetail>(`/api/wholesale/customers/${id}`));
    } catch (err) {
      toast({ title: 'Could not load account', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  // ---- record payment dialog ----
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('CASH');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [paying, setPaying] = useState(false);

  const openPayment = () => {
    setPayAmount(detail ? Math.max(0, detail.outstanding) : 0);
    setPayMethod('CASH');
    setPayRef('');
    setPayNotes('');
    setPayOpen(true);
  };

  const submitPayment = async () => {
    if (!detail) return;
    if (payAmount <= 0) {
      toast({ title: 'Amount required', description: 'Enter a payment amount greater than zero.', variant: 'destructive' });
      return;
    }
    setPaying(true);
    try {
      const res = await apiPost<{ allocations: { invoiceNumber: string }[]; unallocated: number; completedOrders: string[] }>('/api/wholesale/payments', {
        customerId: detail.id,
        amount: payAmount,
        method: payMethod,
        reference: payRef.trim() || null,
        notes: payNotes.trim() || null,
      });
      toast({
        title: 'Payment recorded',
        description: res.allocations.length > 0
          ? `Applied to ${res.allocations.map((a) => a.invoiceNumber).join(', ')}${res.unallocated > 0 ? ` — GH₵ ${(res.unallocated / 100).toFixed(2)} left on account.` : '.'}`
          : 'Held on account — it will auto-apply to future invoices.',
      });
      setPayOpen(false);
      void openDetail(detail.id);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not record payment', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setPaying(false);
    }
  };

  const columns: Column<CustomerRow>[] = [
    {
      key: 'name', header: 'Account',
      render: (c) => (
        <div className="min-w-0">
          <p className="font-medium truncate">{c.businessName || c.name}</p>
          <p className="text-xs text-muted-foreground">{c.code}{c.businessName ? ` · ${c.name}` : ''}</p>
        </div>
      ),
    },
    { key: 'contact', header: 'Contact', className: 'hidden md:table-cell', render: (c) => <span className="text-muted-foreground">{c.phone ?? c.email ?? '—'}</span> },
    { key: 'priceList', header: 'Price list', className: 'hidden lg:table-cell', render: (c) => <span className="text-muted-foreground">{c.priceListName ?? 'Default'}</span> },
    { key: 'credit', header: 'Credit limit', className: 'text-right hidden sm:table-cell', render: (c) => <Money minor={c.creditLimit} /> },
    {
      key: 'outstanding', header: 'Outstanding', className: 'text-right',
      render: (c) => <span className={`tabular-nums font-medium ${c.outstanding > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}><Money minor={c.outstanding} /></span>,
    },
    { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.wholesaleStatus} /> },
  ];

  return (
    <div>
      <PageHeader
        title="Wholesale Customers"
        description="Business accounts with price lists, credit terms and receivables."
        actions={canManage && (
          <Button onClick={openCreate} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> Add Account
          </Button>
        )}
      />

      <div className="mb-3">
        <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by business name, contact, code, phone or email…" />
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(c) => void openDetail(c.id)}
        empty={<EmptyState title="No wholesale accounts yet" description="Add your first wholesale customer to start issuing quotations." />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      {/* ---- create / edit ---- */}
      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        wide
        title={editing ? 'Edit wholesale account' : 'New wholesale account'}
        description={editing ? `Update ${editing.businessName || editing.name} (${editing.code}).` : 'Register a business customer for quotations, orders and credit.'}
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submitForm} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create account'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Contact name" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ama Serwaa" autoFocus={!editing} />
            </Field>
            <Field label="Business name" hint="Trading name used on quotations and invoices.">
              <Input value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="e.g. Serwaa Provisions & Wholesale" />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="024 000 0000" />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="orders@business.gh" />
            </Field>
            <Field label="Address">
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Street, city" />
            </Field>
            <Field label="Tax ID (TIN)">
              <Input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} placeholder="C0012345678" />
            </Field>
            <Field label="Price list" hint="Quantity-break pricing resolves from this list.">
              <Select value={form.priceListId} onValueChange={(v) => setForm({ ...form, priceListId: v })}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Default (product wholesale prices)</SelectItem>
                  {priceLists.map((pl) => <SelectItem key={pl.id} value={pl.id}>{pl.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Sales rep">
              <Select value={form.salesRepId} onValueChange={(v) => setForm({ ...form, salesRepId: v })}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {salesReps.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field
              label="Credit limit"
              hint={editing && !canManageCredit ? 'Requires the wholesale credit management permission.' : 'Maximum outstanding receivable (GH₵).'}
            >
              <MoneyInput value={form.creditLimit} onChange={(v) => setForm({ ...form, creditLimit: Math.max(0, v) })} disabled={!!editing && !canManageCredit} />
            </Field>
            <Field
              label="Credit terms (days)"
              hint={editing && !canManageCredit ? 'Requires the wholesale credit management permission.' : 'Invoice due after this many days (0–120).'}
            >
              <Input
                type="number" min={0} max={120} value={form.creditTermsDays} disabled={!!editing && !canManageCredit}
                onChange={(e) => setForm({ ...form, creditTermsDays: Math.min(120, Math.max(0, parseInt(e.target.value, 10) || 0)) })}
              />
            </Field>
            {editing && (
              <Field label="Account status" hint="HOLD / INACTIVE accounts cannot receive new orders.">
                <Select value={form.wholesaleStatus} onValueChange={(v) => setForm({ ...form, wholesaleStatus: v })}>
                  <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ACTIVE">Active</SelectItem>
                    <SelectItem value="HOLD">On hold</SelectItem>
                    <SelectItem value="INACTIVE">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
          <Field label="Delivery address">
            <Input value={form.deliveryAddress} onChange={(e) => setForm({ ...form, deliveryAddress: e.target.value })} placeholder="Where deliveries are dropped off" />
          </Field>
          <Field label="Delivery notes">
            <Textarea rows={2} value={form.deliveryNotes} onChange={(e) => setForm({ ...form, deliveryNotes: e.target.value })} placeholder="e.g. Deliver before 10am; call on arrival" />
          </Field>
        </div>
      </FormDialog>

      {/* ---- account detail ---- */}
      <FormDialog
        open={!!detail || detailLoading}
        onOpenChange={(o) => { if (!o) setDetail(null); }}
        size="full"
        icon={<Building2 className="h-5 w-5" />}
        title={detail ? detail.businessName || detail.name : 'Loading…'}
        description={detail ? `${detail.code} · ${detail.priceListName ?? 'Default pricing'} · sales rep ${detail.salesRepName ?? 'unassigned'}` : undefined}
        footer={detail && (
          <div className="flex flex-wrap gap-2 justify-end w-full">
            {canRecordPayment && (
              <Button onClick={openPayment} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <HandCoins className="h-4 w-4 mr-1" /> Record payment
              </Button>
            )}
            {canManage && (
              <Button variant="outline" onClick={() => { setDetail(null); openEdit(detail); }}>
                <Pencil className="h-4 w-4 mr-1" /> Edit
              </Button>
            )}
          </div>
        )}
      >
        {!detail ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Loading account…</div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Outstanding</p>
                <p className={`font-semibold mt-0.5 ${detail.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700'}`}><Money minor={detail.outstanding} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Credit limit</p>
                <p className="font-semibold mt-0.5"><Money minor={detail.creditLimit} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Terms</p>
                <p className="font-semibold mt-0.5">{detail.creditTermsDays} days</p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Status</p>
                <p className="font-semibold mt-0.5"><StatusBadge status={detail.wholesaleStatus} /></p>
              </CardContent></Card>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <p><span className="text-muted-foreground">Contact:</span> {detail.name}</p>
              <p><span className="text-muted-foreground">Phone:</span> {detail.phone ?? '—'}</p>
              <p className="truncate"><span className="text-muted-foreground">Email:</span> {detail.email ?? '—'}</p>
              <p><span className="text-muted-foreground">Tax ID:</span> {detail.taxId ?? '—'}</p>
              <p className="sm:col-span-2"><span className="text-muted-foreground">Address:</span> {detail.address ?? '—'}</p>
              <p className="sm:col-span-2"><span className="text-muted-foreground">Delivery:</span> {detail.deliveryAddress ?? '—'}{detail.deliveryNotes ? ` (${detail.deliveryNotes})` : ''}</p>
            </div>

            <div>
              <h3 className="text-sm font-semibold mb-2">Invoices</h3>
              {detail.invoices.length === 0 ? (
                <p className="text-sm text-muted-foreground py-3 border border-dashed rounded-lg text-center">No invoices yet.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-56">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Number</th>
                        <th className="text-left font-medium px-3 py-2">Order</th>
                        <th className="text-left font-medium px-3 py-2">Status</th>
                        <th className="text-right font-medium px-3 py-2">Total</th>
                        <th className="text-right font-medium px-3 py-2">Balance</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.invoices.map((i) => (
                        <tr key={i.id} className="border-t">
                          <td className="px-3 py-2 font-medium">{i.number}</td>
                          <td className="px-3 py-2 text-muted-foreground">{i.orderCode ?? '—'}</td>
                          <td className="px-3 py-2"><StatusBadge status={i.status} /></td>
                          <td className="px-3 py-2 text-right tabular-nums"><Money minor={i.total} /></td>
                          <td className="px-3 py-2 text-right tabular-nums">{i.balance > 0 ? <span className="text-rose-600 font-medium"><Money minor={i.balance} /></span> : '—'}</td>
                          <td className="px-3 py-2 hidden sm:table-cell text-muted-foreground">{formatDate(i.dueDate, false)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold mb-2">Recent payments</h3>
              {detail.payments.length === 0 ? (
                <p className="text-sm text-muted-foreground py-3 border border-dashed rounded-lg text-center">No payments recorded yet.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-56">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Date</th>
                        <th className="text-left font-medium px-3 py-2">Method</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Reference</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Applied to</th>
                        <th className="text-right font-medium px-3 py-2">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.payments.map((p) => (
                        <tr key={p.id} className="border-t">
                          <td className="px-3 py-2 text-muted-foreground">{formatDate(p.receivedAt, false)}</td>
                          <td className="px-3 py-2"><Badge2 tone="sky">{p.method}</Badge2></td>
                          <td className="px-3 py-2 hidden sm:table-cell">{p.reference ?? '—'}</td>
                          <td className="px-3 py-2 hidden sm:table-cell text-muted-foreground">
                            {p.allocations.length > 0 ? p.allocations.map((a) => a.invoiceNumber).join(', ') : 'On account'}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium"><Money minor={p.amount} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </FormDialog>

      {/* ---- record payment ---- */}
      <FormDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        title="Record customer payment"
        description={detail ? `${detail.businessName || detail.name} — outstanding GH₵ ${((detail.outstanding ?? 0) / 100).toFixed(2)}. Payments auto-apply to the oldest unpaid invoices (FIFO); anything extra stays on account.` : undefined}
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setPayOpen(false)} disabled={paying}>Cancel</Button>
            <Button onClick={submitPayment} disabled={paying} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {paying ? 'Recording…' : 'Record payment'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Amount" required>
            <MoneyInput value={payAmount} onChange={setPayAmount} autoFocus />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Method" required>
              <Select value={payMethod} onValueChange={setPayMethod}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CASH">Cash</SelectItem>
                  <SelectItem value="BANK">Bank transfer</SelectItem>
                  <SelectItem value="MOMO">Mobile money</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Reference" hint="Cheque / transfer / MOMO reference">
              <Input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="e.g. TRF-88231" />
            </Field>
          </div>
          <Field label="Notes">
            <Textarea rows={2} value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Optional note…" />
          </Field>
        </div>
      </FormDialog>
    </div>
  );
}
