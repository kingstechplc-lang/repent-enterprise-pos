'use client';
// Repent Enterprise — supplier management: directory, trade balances, payments.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  ConfirmDialog, formatDate, Badge2, SearchInput, PaginationBar, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Plus, Store, HandCoins, Pencil } from 'lucide-react';

type SupplierRow = {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  paymentTerms: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  totalReceived: number;
  totalPaid: number;
  outstanding: number;
};

type SupplierPO = {
  id: string; code: string; status: string; total: number; expectedDate: string | null;
  createdAt: string; lineCount: number; receiptCount: number; qtyOrdered: number; qtyReceived: number;
};

type SupplierPaymentRow = {
  id: string; amount: number; method: string; reference: string | null; paidAt: string;
  notes: string | null; purchaseOrderCode: string | null; createdBy: string | null;
};

type SupplierDetail = SupplierRow & {
  purchaseOrders: SupplierPO[];
  payments: SupplierPaymentRow[];
};

type FormState = {
  name: string; contactPerson: string; phone: string; email: string;
  address: string; paymentTerms: string; notes: string;
};

const EMPTY_FORM: FormState = {
  name: '', contactPerson: '', phone: '', email: '', address: '', paymentTerms: '', notes: '',
};

export default function SuppliersModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'suppliers.manage');
  const canPay = can(user, 'supplier.payments.manage');

  const [activeFilter, setActiveFilter] = useState<'all' | 'true' | 'false'>('all');
  const list = useList<SupplierRow>('/api/suppliers', { active: activeFilter === 'all' ? undefined : activeFilter });

  // ---- add / edit dialog ----
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const openCreate = () => { setEditing(null); setForm(EMPTY_FORM); setFormOpen(true); };
  const openEdit = (s: SupplierRow) => {
    setEditing(s);
    setForm({
      name: s.name,
      contactPerson: s.contactPerson ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      address: s.address ?? '',
      paymentTerms: s.paymentTerms ?? '',
      notes: s.notes ?? '',
    });
    setFormOpen(true);
  };

  const submitSupplier = async () => {
    if (form.name.trim().length < 2) {
      toast({ title: 'Name required', description: 'Enter the supplier name (at least 2 characters).', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        contactPerson: form.contactPerson.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        paymentTerms: form.paymentTerms.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (editing) {
        await apiPatch(`/api/suppliers/${editing.id}`, payload);
        toast({ title: 'Supplier updated', description: `${payload.name} was saved.` });
      } else {
        await apiPost('/api/suppliers', payload);
        toast({ title: 'Supplier added', description: `${payload.name} is now in your supplier directory.` });
      }
      setFormOpen(false);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not save supplier', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  // ---- detail dialog ----
  const [detail, setDetail] = useState<SupplierDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const openDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await apiGet<SupplierDetail>(`/api/suppliers/${id}`));
    } catch (err) {
      toast({ title: 'Could not load supplier', description: errorMessage(err), variant: 'destructive' });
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
  const [payPO, setPayPO] = useState('none');
  const [paying, setPaying] = useState(false);

  const openPayment = () => {
    setPayAmount(detail ? Math.max(0, detail.outstanding) : 0);
    setPayMethod('CASH');
    setPayRef('');
    setPayNotes('');
    setPayPO('none');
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
      await apiPost(`/api/suppliers/${detail.id}/payments`, {
        amount: payAmount,
        method: payMethod,
        reference: payRef.trim() || null,
        notes: payNotes.trim() || null,
        purchaseOrderId: payPO !== 'none' ? payPO : null,
      });
      toast({ title: 'Payment recorded', description: `GH₵ ${(payAmount / 100).toFixed(2)} paid to ${detail.name}.` });
      setPayOpen(false);
      void openDetail(detail.id);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not record payment', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setPaying(false);
    }
  };

  // ---- deactivate / reactivate ----
  const [toggleConfirm, setToggleConfirm] = useState<SupplierRow | null>(null);
  const toggleActive = async () => {
    if (!toggleConfirm) return;
    try {
      await apiPatch(`/api/suppliers/${toggleConfirm.id}`, { isActive: !toggleConfirm.isActive });
      toast({ title: toggleConfirm.isActive ? 'Supplier deactivated' : 'Supplier reactivated', description: toggleConfirm.name });
      list.refresh();
      if (detail?.id === toggleConfirm.id) void openDetail(toggleConfirm.id);
    } catch (err) {
      toast({ title: 'Could not update supplier', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setToggleConfirm(null);
    }
  };

  const columns: Column<SupplierRow>[] = [
    {
      key: 'name',
      header: 'Supplier',
      render: (s) => (
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium truncate">{s.name}</span>
          {!s.isActive && <Badge2 tone="rose">inactive</Badge2>}
        </div>
      ),
    },
    { key: 'contact', header: 'Contact', render: (s) => <span className="text-muted-foreground">{s.contactPerson ?? '—'}</span> },
    { key: 'phone', header: 'Phone', className: 'hidden md:table-cell', render: (s) => <span className="tabular-nums">{s.phone ?? '—'}</span> },
    { key: 'terms', header: 'Terms', className: 'hidden lg:table-cell', render: (s) => <span className="text-muted-foreground">{s.paymentTerms ?? '—'}</span> },
    { key: 'received', header: 'Received', className: 'text-right', render: (s) => <Money minor={s.totalReceived} /> },
    { key: 'paid', header: 'Paid', className: 'text-right hidden sm:table-cell', render: (s) => <Money minor={s.totalPaid} /> },
    {
      key: 'outstanding',
      header: 'Outstanding',
      className: 'text-right',
      render: (s) => <span className={`tabular-nums font-medium ${s.outstanding > 0 ? 'text-rose-600' : 'text-muted-foreground'}`}><Money minor={s.outstanding} /></span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Suppliers"
        description="Supplier directory, purchase history and payment balances."
        actions={canManage && (
          <Button onClick={openCreate} className="bg-emerald-700 hover:bg-emerald-800 text-white">
            <Plus className="h-4 w-4 mr-1" /> Add Supplier
          </Button>
        )}
      />

      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="flex-1">
          <SearchInput value={list.q} onChange={list.setQ} placeholder="Search by name, phone or contact person…" />
        </div>
        <Select value={activeFilter} onValueChange={(v) => setActiveFilter(v as 'all' | 'true' | 'false')}>
          <SelectTrigger className="w-full sm:w-[150px] bg-background" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All suppliers</SelectItem>
            <SelectItem value="true">Active only</SelectItem>
            <SelectItem value="false">Inactive only</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        columns={columns}
        rows={list.items}
        loading={list.loading}
        onRowClick={(s) => void openDetail(s.id)}
        empty={<EmptyState title="No suppliers yet" description="Add your first supplier to start raising purchase orders." action={canManage && (
          <Button onClick={openCreate} variant="outline"><Plus className="h-4 w-4 mr-1" /> Add Supplier</Button>
        )} />}
      />
      <PaginationBar page={list.page} totalPages={list.totalPages} onPage={list.setPage} total={list.total} />

      {/* ---- Add / Edit supplier ---- */}
      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editing ? 'Edit supplier' : 'Add supplier'}
        description={editing ? `Update details for ${editing.name}.` : 'Register a new supplier for purchasing.'}
        footer={
          <div className="flex gap-2 justify-end w-full">
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submitSupplier} disabled={saving} className="bg-emerald-700 hover:bg-emerald-800 text-white">
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add supplier'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Field label="Supplier name" required hint="Trading name as it appears on invoices.">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. KINGSTECH Trading Ltd" autoFocus />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Contact person">
              <Input value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} placeholder="e.g. Kwame Mensah" />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. 024 000 1111" />
            </Field>
          </div>
          <Field label="Email">
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="orders@supplier.example" />
          </Field>
          <Field label="Address">
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Street, city" />
          </Field>
          <Field label="Payment terms" hint="e.g. Net 30, Cash on delivery">
            <Input value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} placeholder="Net 30" />
          </Field>
          <Field label="Notes">
            <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Anything useful for the purchasing team…" />
          </Field>
        </div>
      </FormDialog>

      {/* ---- Supplier detail ---- */}
      <FormDialog
        open={!!detail || detailLoading}
        onOpenChange={(o) => { if (!o) setDetail(null); }}
        size="full"
        icon={<Store className="h-5 w-5" />}
        title={detail?.name ?? 'Loading…'}
        description="Purchase history, payments and outstanding balance."
        footer={detail && (
          <div className="flex flex-wrap gap-2 justify-end w-full">
            {detail.isActive && canPay && (
              <Button onClick={openPayment} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                <HandCoins className="h-4 w-4 mr-1" /> Record payment
              </Button>
            )}
            {canManage && (
              <Button variant="outline" onClick={() => { setDetail(null); openEdit(detail); }}>
                <Pencil className="h-4 w-4 mr-1" /> Edit
              </Button>
            )}
            {canManage && (
              <Button variant="outline" className={detail.isActive ? 'text-rose-600 border-rose-200 hover:bg-rose-50' : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'} onClick={() => setToggleConfirm(detail)}>
                {detail.isActive ? 'Deactivate' : 'Reactivate'}
              </Button>
            )}
          </div>
        )}
      >
        {!detail ? (
          <div className="py-10 text-center text-sm text-muted-foreground">Loading supplier…</div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Received</p>
                <p className="font-semibold mt-0.5"><Money minor={detail.totalReceived} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Paid</p>
                <p className="font-semibold mt-0.5"><Money minor={detail.totalPaid} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Outstanding</p>
                <p className={`font-semibold mt-0.5 ${detail.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700'}`}><Money minor={detail.outstanding} /></p>
              </CardContent></Card>
              <Card><CardContent className="p-3">
                <p className="text-xs text-muted-foreground uppercase">Orders</p>
                <p className="font-semibold mt-0.5">{detail.purchaseOrders.length}</p>
              </CardContent></Card>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <p><span className="text-muted-foreground">Contact person:</span> {detail.contactPerson ?? '—'}</p>
              <p><span className="text-muted-foreground">Phone:</span> {detail.phone ?? '—'}</p>
              <p className="truncate"><span className="text-muted-foreground">Email:</span> {detail.email ?? '—'}</p>
              <p><span className="text-muted-foreground">Payment terms:</span> {detail.paymentTerms ?? '—'}</p>
              <p className="sm:col-span-2"><span className="text-muted-foreground">Address:</span> {detail.address ?? '—'}</p>
              {detail.notes && <p className="sm:col-span-2 text-muted-foreground">{detail.notes}</p>}
            </div>

            <div>
              <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><Store className="h-4 w-4" /> Recent purchase orders</h3>
              {detail.purchaseOrders.length === 0 ? (
                <p className="text-sm text-muted-foreground py-3 border border-dashed rounded-lg text-center">No purchase orders for this supplier yet.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-60">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Code</th>
                        <th className="text-left font-medium px-3 py-2">Status</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Created</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Lines</th>
                        <th className="text-right font-medium px-3 py-2">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.purchaseOrders.map((po) => (
                        <tr key={po.id} className="border-t">
                          <td className="px-3 py-2 font-medium">{po.code}</td>
                          <td className="px-3 py-2"><StatusBadge status={po.status} /></td>
                          <td className="px-3 py-2 text-muted-foreground hidden sm:table-cell">{formatDate(po.createdAt, false)}</td>
                          <td className="px-3 py-2 hidden sm:table-cell">{po.lineCount} · {po.qtyReceived}/{po.qtyOrdered} rcv</td>
                          <td className="px-3 py-2 text-right"><Money minor={po.total} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold mb-2 flex items-center gap-1.5"><HandCoins className="h-4 w-4" /> Recent payments</h3>
              {detail.payments.length === 0 ? (
                <p className="text-sm text-muted-foreground py-3 border border-dashed rounded-lg text-center">No payments recorded yet.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-60">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Date</th>
                        <th className="text-left font-medium px-3 py-2">Method</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Reference</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">PO</th>
                        <th className="text-left font-medium px-3 py-2 hidden md:table-cell">By</th>
                        <th className="text-right font-medium px-3 py-2">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.payments.map((p) => (
                        <tr key={p.id} className="border-t">
                          <td className="px-3 py-2 text-muted-foreground">{formatDate(p.paidAt)}</td>
                          <td className="px-3 py-2"><Badge2 tone="sky">{p.method}</Badge2></td>
                          <td className="px-3 py-2 hidden sm:table-cell">{p.reference ?? '—'}</td>
                          <td className="px-3 py-2 hidden sm:table-cell">{p.purchaseOrderCode ?? '—'}</td>
                          <td className="px-3 py-2 hidden md:table-cell">{p.createdBy ?? '—'}</td>
                          <td className="px-3 py-2 text-right font-medium"><Money minor={p.amount} /></td>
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

      {/* ---- Record payment ---- */}
      <FormDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        title="Record supplier payment"
        description={detail ? `Payment to ${detail.name}. Outstanding: GH₵ ${((detail.outstanding ?? 0) / 100).toFixed(2)}` : undefined}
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
          <Field label="Apply to purchase order" hint="Optional — links the payment to a specific order.">
            <Select value={payPO} onValueChange={setPayPO}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">General payment (no PO)</SelectItem>
                {(detail?.purchaseOrders ?? []).map((po) => (
                  <SelectItem key={po.id} value={po.id}>{po.code} — GH₵ {(po.total / 100).toFixed(2)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Notes">
            <Textarea rows={2} value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Optional note…" />
          </Field>
        </div>
      </FormDialog>

      {/* ---- Deactivate / reactivate confirm ---- */}
      <ConfirmDialog
        open={!!toggleConfirm}
        onOpenChange={(o) => { if (!o) setToggleConfirm(null); }}
        title={toggleConfirm?.isActive ? 'Deactivate supplier?' : 'Reactivate supplier?'}
        description={toggleConfirm?.isActive
          ? `${toggleConfirm.name} will be hidden from new purchase orders. History is preserved.`
          : `${toggleConfirm?.name} will become available for purchase orders again.`}
        onConfirm={toggleActive}
        confirmLabel={toggleConfirm?.isActive ? 'Deactivate' : 'Reactivate'}
        destructive={toggleConfirm?.isActive}
      />
    </div>
  );
}
