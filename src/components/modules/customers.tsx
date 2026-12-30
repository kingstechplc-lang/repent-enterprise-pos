'use client';
// Repent Enterprise — customers directory: profiles, groups, purchase history,
// loyalty and the consent ledger (JOURNEY / MARKETING / REMINDERS).
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, ApiClientError } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field, StatusBadge,
  ConfirmDialog, formatDate, Badge2, SearchInput, EmptyState, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Plus, Pencil, Users, Heart, Baby, Tags, ShieldCheck, Lock } from 'lucide-react';
import { CONSENT_TYPES, JOURNEY_STAGE_LABELS } from '@/lib/types';

type CustomerRow = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  type: string;
  customerGroupId: string | null;
  groupName: string | null;
  businessName: string | null;
  wholesaleStatus: string;
  loyaltyPoints: number;
  isActive: boolean;
  createdAt: string;
  totalSpend: number;
};

type Consent = {
  id: string; type: string; granted: boolean; version: string;
  source: string | null; grantedAt: string | null; revokedAt: string | null;
};

type LoyaltyTx = { id: string; type: string; points: number; note: string | null; createdAt: string; createdBy: string | null };

type CustomerDetail = {
  customer: {
    id: string; code: string; name: string; phone: string | null; email: string | null; address: string | null;
    type: string; customerGroupId: string | null; groupName: string | null; groupDiscountBp: number | null;
    birthday: string | null;
    businessName: string | null; taxId: string | null; creditLimit: number; creditTermsDays: number;
    priceListName: string | null; salesRepName: string | null; wholesaleStatus: string;
    deliveryAddress: string | null; deliveryNotes: string | null; notes: string | null;
    isActive: boolean; createdAt: string;
  };
  consents: Consent[];
  journey: { id: string; stage: string; optedOut: boolean; enrolledAt: string; hiddenFields: string[] } | null;
  loyalty: { pointsBalance: number; transactions: LoyaltyTx[] } | null;
  purchases: { count: number; totalSpend: number; lastPurchaseAt: string | null };
  recentSales: { id: string; code: string; createdAt: string; total: number; status: string; channel: string }[];
  canViewSensitive: boolean;
};

type Group = { id: string; name: string; discountBp: number; description: string | null; customerCount: number };

const CONSENT_META: Record<string, { title: string; description: string; icon: React.ReactNode }> = {
  JOURNEY: { title: 'Mother & Baby Journey', description: 'Retail service journey enrollment (stage-specific offers and reminders). Required before any journey data is collected.', icon: <Baby className="h-4 w-4" /> },
  MARKETING: { title: 'Marketing Messages', description: 'Promotional offers and campaigns by SMS, call or WhatsApp. Messages must not be sent unless this consent is granted.', icon: <Tags className="h-4 w-4" /> },
  REMINDERS: { title: 'Service Reminders', description: 'Operational reminders such as ready-for-pickup notices and reorder nudges.', icon: <ShieldCheck className="h-4 w-4" /> },
};

export function tierOf(points: number): 'Bronze' | 'Silver' | 'Gold' {
  if (points >= 5000) return 'Gold';
  if (points >= 1000) return 'Silver';
  return 'Bronze';
}

type CustomerForm = {
  name: string; phone: string; email: string; address: string; birthday: string;
  type: 'RETAIL' | 'WHOLESALE'; customerGroupId: string;
  businessName: string; taxId: string; wholesaleStatus: string; creditLimit: number;
  deliveryAddress: string; deliveryNotes: string; notes: string;
};

const EMPTY_FORM: CustomerForm = {
  name: '', phone: '', email: '', address: '', birthday: '', type: 'RETAIL', customerGroupId: '',
  businessName: '', taxId: '', wholesaleStatus: 'ACTIVE', creditLimit: 0,
  deliveryAddress: '', deliveryNotes: '', notes: '',
};

export default function CustomersModule() {
  const { user, setView } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'customers.manage');
  const canCredit = can(user, 'wholesale.credit.manage');

  const [tab, setTab] = useState<'directory' | 'groups'>('directory');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const list = useList<CustomerRow>('/api/customers', {
    type: typeFilter === 'all' ? undefined : typeFilter,
    active: activeFilter === 'all' ? undefined : activeFilter,
  });

  useEffect(() => {
    const t = setTimeout(() => { list.setQ(search.trim()); list.setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // ---- groups ----
  const [groups, setGroups] = useState<Group[]>([]);
  const loadGroups = useCallback(async () => {
    try {
      const data = await apiGet<{ items: Group[] }>('/api/customers/groups?pageSize=200');
      setGroups(data.items ?? []);
    } catch { /* non-managers cannot list groups */ }
  }, []);
  useEffect(() => { if (canManage) loadGroups(); }, [canManage, loadGroups]);

  const [groupOpen, setGroupOpen] = useState(false);
  const [groupForm, setGroupForm] = useState({ name: '', percent: '', description: '' });
  const [groupSaving, setGroupSaving] = useState(false);

  const submitGroup = async () => {
    const bp = Math.round((parseFloat(groupForm.percent || '0') || 0) * 100);
    setGroupSaving(true);
    try {
      await apiPost('/api/customers/groups', { name: groupForm.name, discountBp: bp, description: groupForm.description || null });
      toast({ title: 'Group created', description: `${groupForm.name} — ${groupForm.percent || '0'}% discount.` });
      setGroupOpen(false);
      setGroupForm({ name: '', percent: '', description: '' });
      loadGroups();
    } catch (err) {
      toast({ title: 'Could not create group', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setGroupSaving(false);
    }
  };

  // ---- create / edit dialog ----
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CustomerForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const openCreate = () => { setEditingId(null); setForm(EMPTY_FORM); setFormOpen(true); };
  const openEdit = (c: CustomerDetail['customer']) => {
    setEditingId(c.id);
    setForm({
      name: c.name,
      phone: c.phone ?? '',
      email: c.email ?? '',
      address: c.address ?? '',
      birthday: c.birthday ? String(c.birthday).slice(0, 10) : '',
      type: c.type === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
      customerGroupId: c.customerGroupId ?? '',
      businessName: c.businessName ?? '',
      taxId: c.taxId ?? '',
      wholesaleStatus: c.wholesaleStatus ?? 'ACTIVE',
      creditLimit: c.creditLimit,
      deliveryAddress: c.deliveryAddress ?? '',
      deliveryNotes: c.deliveryNotes ?? '',
      notes: c.notes ?? '',
    });
    setFormOpen(true);
  };

  const submitForm = async () => {
    if (form.name.trim().length < 2) {
      toast({ title: 'Name required', description: 'Enter the customer name (at least 2 characters).', variant: 'destructive' });
      return;
    }
    setSaving(true);
    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      address: form.address.trim() || null,
      birthday: form.birthday || null,
      customerGroupId: form.customerGroupId || null,
      notes: form.notes.trim() || null,
    };
    if (form.type === 'WHOLESALE') {
      payload.type = 'WHOLESALE';
      payload.businessName = form.businessName.trim() || null;
      payload.taxId = form.taxId.trim() || null;
      payload.wholesaleStatus = form.wholesaleStatus;
      payload.deliveryAddress = form.deliveryAddress.trim() || null;
      payload.deliveryNotes = form.deliveryNotes.trim() || null;
      payload.creditLimit = form.creditLimit;
    } else {
      payload.type = 'RETAIL';
    }
    try {
      if (editingId) {
        await apiPatch(`/api/customers/${editingId}`, payload);
        toast({ title: 'Customer updated', description: `${form.name.trim()} saved.` });
      } else {
        await apiPost('/api/customers', payload);
        toast({ title: 'Customer created', description: `${form.name.trim()} added to the directory.` });
      }
      setFormOpen(false);
      list.refresh();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'DUPLICATE_CUSTOMER' && err.details?.customerName) {
        toast({
          title: 'Duplicate phone number',
          description: `${err.details.customerName} (${err.details.customerCode ?? 'existing customer'}) already uses ${err.details.phone ?? 'this number'}.`,
          variant: 'destructive',
        });
      } else {
        toast({ title: 'Could not save customer', description: errorMessage(err), variant: 'destructive' });
      }
    } finally {
      setSaving(false);
    }
  };

  // ---- detail dialog ----
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState('profile');
  const [consentSource, setConsentSource] = useState<'counter' | 'phone' | 'online'>('counter');
  const [revokeType, setRevokeType] = useState<string | null>(null);

  const openDetail = async (row: CustomerRow) => {
    setDetailLoading(true);
    setDetail(null);
    setDetailTab('profile');
    try {
      const d = await apiGet<CustomerDetail>(`/api/customers/${row.id}`);
      setDetail(d);
    } catch (err) {
      toast({ title: 'Could not load customer', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!detail) return;
    try {
      const d = await apiGet<CustomerDetail>(`/api/customers/${detail.customer.id}`);
      setDetail(d);
    } catch { /* keep current */ }
  };

  const setConsent = async (type: string, granted: boolean) => {
    if (!detail) return;
    try {
      await apiPost(`/api/customers/${detail.customer.id}/consents`, { type, granted, source: consentSource });
      toast({
        title: granted ? 'Consent granted' : 'Consent revoked',
        description: `${CONSENT_META[type]?.title ?? type} — ${granted ? 'recorded with timestamp for the audit trail.' : 'the customer will no longer receive these messages.'}`,
      });
      await refreshDetail();
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not update consent', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const columns: Column<CustomerRow>[] = [
    { key: 'code', header: 'Code', render: (r) => <span className="font-mono text-xs text-muted-foreground">{r.code}</span> },
    {
      key: 'name', header: 'Customer',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-medium truncate">{r.name}</p>
          {r.businessName && <p className="text-xs text-muted-foreground truncate">{r.businessName}</p>}
        </div>
      ),
    },
    { key: 'phone', header: 'Phone', className: 'hidden sm:table-cell', render: (r) => <span className="tabular-nums">{r.phone ?? '—'}</span> },
    { key: 'type', header: 'Type', render: (r) => <Badge2 tone={r.type === 'WHOLESALE' ? 'sky' : 'slate'}>{r.type.toLowerCase()}</Badge2> },
    { key: 'group', header: 'Group', className: 'hidden md:table-cell', render: (r) => r.groupName ?? <span className="text-muted-foreground">—</span> },
    { key: 'points', header: 'Points', className: 'hidden lg:table-cell text-right', render: (r) => <span className="tabular-nums">{r.loyaltyPoints.toLocaleString('en-GH')}</span> },
    { key: 'spend', header: 'Lifetime spend', className: 'text-right', render: (r) => <Money minor={r.totalSpend} className="tabular-nums font-medium" /> },
    {
      key: 'status', header: 'Status',
      render: (r) => r.isActive
        ? <Badge2 tone="green">active</Badge2>
        : <><Badge2 tone="rose">inactive</Badge2>{r.type === 'WHOLESALE' && r.wholesaleStatus !== 'ACTIVE' && <span className="ml-1"><Badge2 tone="amber">{r.wholesaleStatus.toLowerCase()}</Badge2></span>}</>,
    },
  ];

  const c = detail?.customer;

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Retail and wholesale customer directory with loyalty, purchase history and consent records."
        actions={canManage ? (
          <Button onClick={openCreate} className="bg-emerald-600 hover:bg-emerald-700"><Plus className="h-4 w-4 mr-1" /> Add customer</Button>
        ) : undefined}
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'directory' | 'groups')}>
        <TabsList>
          <TabsTrigger value="directory"><Users className="h-4 w-4" /> Directory</TabsTrigger>
          {canManage && <TabsTrigger value="groups"><Tags className="h-4 w-4" /> Groups</TabsTrigger>}
        </TabsList>

        {/* ------------------------------ DIRECTORY ------------------------------ */}
        <TabsContent value="directory" className="mt-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
            <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone, code or business…" />
            <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); list.setPage(1); }}>
              <SelectTrigger className="bg-background" aria-label="Filter by type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem value="RETAIL">Retail</SelectItem>
                <SelectItem value="WHOLESALE">Wholesale</SelectItem>
              </SelectContent>
            </Select>
            <Select value={activeFilter} onValueChange={(v) => { setActiveFilter(v); list.setPage(1); }}>
              <SelectTrigger className="bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="true">Active only</SelectItem>
                <SelectItem value="false">Inactive only</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <DataTable
            columns={columns}
            rows={list.items} disablePagination pagination={list.pagination}
            loading={list.loading}
            onRowClick={openDetail}
            empty={<EmptyState title="No customers found" description={search ? 'No customers match your search.' : 'Customers will appear here once created at the POS or in this module.'} />}
          />
        </TabsContent>

        {/* ------------------------------- GROUPS -------------------------------- */}
        <TabsContent value="groups" className="mt-4">
          <div className="flex justify-end mb-3">
            <Button onClick={() => setGroupOpen(true)} className="bg-emerald-600 hover:bg-emerald-700"><Plus className="h-4 w-4 mr-1" /> Add group</Button>
          </div>
          <DataTable<Group & { id: string }>
            columns={[
              { key: 'name', header: 'Group', render: (g) => <span className="font-medium">{g.name}</span> },
              { key: 'discount', header: 'Discount', render: (g) => <Badge2 tone={g.discountBp > 0 ? 'green' : 'slate'}>{(g.discountBp / 100).toFixed(2).replace(/\.00$/, '')}%</Badge2> },
              { key: 'description', header: 'Description', className: 'hidden md:table-cell', render: (g) => g.description ?? <span className="text-muted-foreground">—</span> },
              { key: 'count', header: 'Customers', className: 'text-right', render: (g) => <span className="tabular-nums">{g.customerCount}</span> },
            ]}
            rows={groups}
            loading={false}
            empty={<EmptyState title="No customer groups" description="Groups let you apply a standing discount to segments such as schools or loyal regulars." />}
          />
        </TabsContent>
      </Tabs>

      {/* ---------------------------- CREATE / EDIT ---------------------------- */}
      <FormDialog
        open={formOpen}
        onOpenChange={(o) => { if (!saving) setFormOpen(o); }}
        title={editingId ? 'Edit customer' : 'Add customer'}
        description={editingId ? 'Update the customer profile. Changes are audited.' : 'Create a new retail or wholesale customer.'}
      >
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Name" required>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Akosua Boateng" />
            </Field>
            <Field label="Phone" hint="Stored without spaces/dashes; duplicates are rejected.">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. 020 812 3456" inputMode="tel" />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Email">
              <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@example.com" type="email" />
            </Field>
            <Field label="Birthday (optional)" hint="Used once a year for the consent-gated birthday greeting (Communication → Automation).">
              <Input type="date" value={form.birthday} onChange={(e) => setForm({ ...form, birthday: e.target.value })} />
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Customer type">
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as 'RETAIL' | 'WHOLESALE' })}>
                <SelectTrigger className="bg-background" aria-label="Customer type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="RETAIL">Retail</SelectItem>
                  <SelectItem value="WHOLESALE">Wholesale</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Customer group">
              <Select value={form.customerGroupId || 'none'} onValueChange={(v) => setForm({ ...form, customerGroupId: v === 'none' ? '' : v })}>
                <SelectTrigger className="bg-background" aria-label="Customer group"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No group</SelectItem>
                  {groups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>{g.name} ({(g.discountBp / 100).toFixed(1).replace(/\.0$/, '')}%)</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Address">
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Street, town" />
            </Field>
          </div>

          {form.type === 'WHOLESALE' && (
            <div className="rounded-lg border bg-muted/30 p-3 space-y-3">
              <p className="text-sm font-medium flex items-center gap-1.5"><Tags className="h-4 w-4" /> Wholesale account</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Business name">
                  <Input value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="e.g. Asante Trading Co." />
                </Field>
                <Field label="Tax ID (TIN)">
                  <Input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} placeholder="e.g. TIN-004512" />
                </Field>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Trade status">
                  <Select value={form.wholesaleStatus} onValueChange={(v) => setForm({ ...form, wholesaleStatus: v })}>
                    <SelectTrigger className="bg-background" aria-label="Trade status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ACTIVE">Active</SelectItem>
                      <SelectItem value="HOLD">On hold</SelectItem>
                      <SelectItem value="INACTIVE">Inactive</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Credit limit" hint={canCredit ? undefined : 'Requires wholesale credit permission to change.'}>
                  <MoneyInput value={form.creditLimit} onChange={(v) => setForm({ ...form, creditLimit: v })} disabled={!canCredit} />
                </Field>
              </div>
              <Field label="Delivery address">
                <Input value={form.deliveryAddress} onChange={(e) => setForm({ ...form, deliveryAddress: e.target.value })} placeholder="Where orders are delivered" />
              </Field>
              <Field label="Delivery notes">
                <Textarea rows={2} value={form.deliveryNotes} onChange={(e) => setForm({ ...form, deliveryNotes: e.target.value })} placeholder="Gate colour, contact person, preferred hours…" />
              </Field>
            </div>
          )}

          <Field label="Internal notes">
            <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Preferences, alternate contact, etc." />
          </Field>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submitForm} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700">
            {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create customer'}
          </Button>
        </div>
      </FormDialog>

      {/* ------------------------------ ADD GROUP ------------------------------ */}
      <FormDialog
        open={groupOpen}
        onOpenChange={setGroupOpen}
        title="Add customer group"
        description="A standing discount applied to every member at the POS."
      >
        <div className="space-y-4">
          <Field label="Group name" required>
            <Input value={groupForm.name} onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })} placeholder="e.g. School bulk buyers" />
          </Field>
          <Field label="Discount %" hint="0–100. Applied to eligible sales for group members.">
            <Input inputMode="decimal" value={groupForm.percent} onChange={(e) => setGroupForm({ ...groupForm, percent: e.target.value })} placeholder="e.g. 5 or 2.5" />
          </Field>
          <Field label="Description">
            <Textarea rows={2} value={groupForm.description} onChange={(e) => setGroupForm({ ...groupForm, description: e.target.value })} placeholder="Who belongs to this group?" />
          </Field>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => setGroupOpen(false)} disabled={groupSaving}>Cancel</Button>
          <Button onClick={submitGroup} disabled={groupSaving || groupForm.name.trim().length < 2} className="bg-emerald-600 hover:bg-emerald-700">
            {groupSaving ? 'Creating…' : 'Create group'}
          </Button>
        </div>
      </FormDialog>

      {/* ------------------------------- DETAIL -------------------------------- */}
      <FormDialog
        open={!!detail || detailLoading}
        onOpenChange={(o) => { if (!o) { setDetail(null); setRevokeType(null); } }}
        size="xl"
        icon={<Users className="h-5 w-5" />}
        title={c ? `${c.name}` : 'Loading customer…'}
        description={c ? `${c.code} · ${c.type.toLowerCase()} customer · joined ${formatDate(c.createdAt, false)}` : undefined}
      >
        {detailLoading && !detail && <p className="text-sm text-muted-foreground py-8 text-center">Loading customer…</p>}
        {detail && c && (
          <div className="space-y-4">
            <Tabs value={detailTab} onValueChange={setDetailTab}>
              <TabsList className="flex-wrap">
                <TabsTrigger value="profile">Profile</TabsTrigger>
                <TabsTrigger value="purchases">Purchases</TabsTrigger>
                <TabsTrigger value="loyalty"><Heart className="h-3.5 w-3.5" /> Loyalty</TabsTrigger>
                <TabsTrigger value="consents"><ShieldCheck className="h-3.5 w-3.5" /> Consents</TabsTrigger>
              </TabsList>

              {/* Profile tab */}
              <TabsContent value="profile" className="mt-3 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <Card><CardContent className="p-3">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Purchases</p>
                    <p className="text-lg font-semibold mt-0.5">{detail.purchases.count}</p>
                  </CardContent></Card>
                  <Card><CardContent className="p-3">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Lifetime spend</p>
                    <p className="text-lg font-semibold mt-0.5"><Money minor={detail.purchases.totalSpend} /></p>
                  </CardContent></Card>
                  <Card><CardContent className="p-3">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">Last purchase</p>
                    <p className="text-sm font-semibold mt-1">{formatDate(detail.purchases.lastPurchaseAt, false)}</p>
                  </CardContent></Card>
                </div>

                <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                  <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Phone</span><span className="tabular-nums">{c.phone ?? '—'}</span></div>
                  <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Email</span><span className="truncate max-w-[180px]">{c.email ?? '—'}</span></div>
                  <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Group</span><span>{c.groupName ?? '—'}{c.groupDiscountBp ? ` (${(c.groupDiscountBp / 100).toFixed(1).replace(/\.0$/, '')}%)` : ''}</span></div>
                  <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Status</span><span>{c.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="rose">inactive</Badge2>}</span></div>
                  <div className="flex justify-between border-b py-1.5 sm:col-span-2"><span className="text-muted-foreground">Address</span><span className="text-right">{c.address ?? '—'}</span></div>
                  {c.type === 'WHOLESALE' && (
                    <>
                      <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Business</span><span>{c.businessName ?? '—'}</span></div>
                      <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Tax ID</span><span>{c.taxId ?? '—'}</span></div>
                      <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Credit limit</span><span><Money minor={c.creditLimit} /> · {c.creditTermsDays} days</span></div>
                      <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Trade status</span><span><StatusBadge status={c.wholesaleStatus} /></span></div>
                      {c.priceListName && <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Price list</span><span>{c.priceListName}</span></div>}
                      {c.salesRepName && <div className="flex justify-between border-b py-1.5"><span className="text-muted-foreground">Sales rep</span><span>{c.salesRepName}</span></div>}
                      {c.deliveryAddress && <div className="flex justify-between border-b py-1.5 sm:col-span-2"><span className="text-muted-foreground">Delivery address</span><span className="text-right">{c.deliveryAddress}</span></div>}
                      {c.deliveryNotes && <div className="flex justify-between border-b py-1.5 sm:col-span-2"><span className="text-muted-foreground">Delivery notes</span><span className="text-right">{c.deliveryNotes}</span></div>}
                    </>
                  )}
                  {c.notes && <div className="sm:col-span-2 border-b py-1.5"><span className="text-muted-foreground">Notes: </span>{c.notes}</div>}
                </div>

                {detail.journey && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Baby className="h-4 w-4 text-emerald-700 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-emerald-900">Mother & Baby Journey</p>
                        <p className="text-xs text-emerald-800">
                          {JOURNEY_STAGE_LABELS[detail.journey.stage] ?? detail.journey.stage} · enrolled {formatDate(detail.journey.enrolledAt, false)}
                          {detail.journey.optedOut && ' · opted out'}
                        </p>
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => { setDetail(null); setView('journeys'); }}>Open journey</Button>
                  </div>
                )}

                {(() => {
                  const mk = detail.consents.find((x) => x.type === 'MARKETING');
                  return (
                    <div className={`rounded-lg border p-3 text-sm flex items-start gap-2 ${mk?.granted ? 'border-muted bg-muted/30 text-muted-foreground' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                      <Tags className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>
                        Marketing consent: <strong>{mk ? (mk.granted ? 'granted' : 'revoked') : 'not set'}</strong>.
                        {!mk?.granted && ' Do not send promotional messages to this customer.'}
                      </span>
                    </div>
                  );
                })()}
              </TabsContent>

              {/* Purchases tab */}
              <TabsContent value="purchases" className="mt-3">
                <div className="border rounded-lg overflow-auto max-h-80">
                  <table className="w-full text-sm">
                    <thead className="thead-brand sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Receipt</th>
                        <th className="text-left font-medium px-3 py-2">Date</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Channel</th>
                        <th className="text-left font-medium px-3 py-2">Status</th>
                        <th className="text-right font-medium px-3 py-2">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.recentSales.length === 0 && (
                        <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">No purchases yet.</td></tr>
                      )}
                      {detail.recentSales.map((s) => (
                        <tr key={s.id} className="border-t">
                          <td className="px-3 py-2 font-medium">{s.code}</td>
                          <td className="px-3 py-2 text-muted-foreground">{formatDate(s.createdAt)}</td>
                          <td className="px-3 py-2 hidden sm:table-cell">{s.channel.toLowerCase()}</td>
                          <td className="px-3 py-2"><StatusBadge status={s.status} /></td>
                          <td className="px-3 py-2 text-right font-medium"><Money minor={s.total} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </TabsContent>

              {/* Loyalty tab */}
              <TabsContent value="loyalty" className="mt-3 space-y-3">
                {detail.loyalty ? (
                  <>
                    <div className="flex items-center gap-4 rounded-lg border bg-muted/30 p-4">
                      <div>
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">Points balance</p>
                        <p className="text-2xl font-semibold tabular-nums">{detail.loyalty.pointsBalance.toLocaleString('en-GH')}</p>
                      </div>
                      <div className="ml-auto text-right">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Tier</p>
                        <Badge2 tone={tierOf(detail.loyalty.pointsBalance) === 'Gold' ? 'amber' : tierOf(detail.loyalty.pointsBalance) === 'Silver' ? 'sky' : 'slate'}>
                          {tierOf(detail.loyalty.pointsBalance)}
                        </Badge2>
                      </div>
                    </div>
                    <div className="border rounded-lg overflow-auto max-h-72">
                      <table className="w-full text-sm">
                        <thead className="thead-brand sticky top-0">
                          <tr>
                            <th className="text-left font-medium px-3 py-2">Type</th>
                            <th className="text-right font-medium px-3 py-2">Points</th>
                            <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Note</th>
                            <th className="text-left font-medium px-3 py-2">Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.loyalty.transactions.length === 0 && (
                            <tr><td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">No loyalty activity yet.</td></tr>
                          )}
                          {detail.loyalty.transactions.map((t) => (
                            <tr key={t.id} className="border-t">
                              <td className="px-3 py-2"><Badge2 tone={t.type === 'EARN' ? 'green' : t.type === 'REDEEM' ? 'amber' : 'slate'}>{t.type.toLowerCase()}</Badge2></td>
                              <td className={`px-3 py-2 text-right tabular-nums font-medium ${t.points >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{t.points >= 0 ? '+' : ''}{t.points}</td>
                              <td className="px-3 py-2 hidden sm:table-cell text-muted-foreground">{t.note ?? '—'}</td>
                              <td className="px-3 py-2 text-muted-foreground">{formatDate(t.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <EmptyState title="No loyalty account" description="This customer has not earned or been awarded any loyalty points yet." />
                )}
              </TabsContent>

              {/* Consents tab */}
              <TabsContent value="consents" className="mt-3 space-y-3">
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                  <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>Consent is purpose-specific and audited. Marketing messages require an explicit MARKETING grant; journey enrollment requires a JOURNEY grant.</span>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2 text-sm">
                    <Label className="text-muted-foreground">Record source</Label>
                    <Select value={consentSource} onValueChange={(v) => setConsentSource(v as 'counter' | 'phone' | 'online')}>
                      <SelectTrigger className="w-[140px] bg-background h-8" aria-label="Consent source"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="counter">At counter</SelectItem>
                        <SelectItem value="phone">By phone</SelectItem>
                        <SelectItem value="online">Online</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {CONSENT_TYPES.map((type) => {
                  const record = detail.consents.find((x) => x.type === type);
                  const meta = CONSENT_META[type];
                  return (
                    <div key={type} className="rounded-lg border p-3">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="mt-0.5 text-muted-foreground">{meta.icon}</span>
                          <div className="min-w-0">
                            <p className="font-medium">{meta.title}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{meta.description}</p>
                            <p className="text-xs text-muted-foreground mt-1">
                              {record?.grantedAt && <>Granted {formatDate(record.grantedAt)}{record.source ? ` (${record.source})` : ''}.</>}
                              {record?.revokedAt && <> Revoked {formatDate(record.revokedAt)}.</>}
                              {!record && 'No consent recorded yet.'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {record?.granted ? <Badge2 tone="green">granted</Badge2>
                            : record ? <Badge2 tone="rose">revoked</Badge2>
                            : <Badge2 tone="slate">not set</Badge2>}
                          {canManage && (
                            record?.granted ? (
                              <Button variant="outline" size="sm" className="h-8 text-rose-700 border-rose-200 hover:bg-rose-50" onClick={() => setRevokeType(type)}>Revoke</Button>
                            ) : (
                              <Button size="sm" className="h-8 bg-emerald-600 hover:bg-emerald-700" onClick={() => setConsent(type, true)}>Grant</Button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {(() => {
                  const j = detail.consents.find((x) => x.type === 'JOURNEY');
                  return !j?.granted && canManage ? (
                    <p className="text-xs text-muted-foreground flex items-center gap-1"><Lock className="h-3 w-3" /> Granting JOURNEY consent enrolls the customer in the Mother & Baby journey — nothing is collected before that.</p>
                  ) : null;
                })()}
              </TabsContent>
            </Tabs>

            {canManage && (
              <div className="flex justify-end pt-2 border-t">
                <Button variant="outline" onClick={() => { const cc = detail.customer; setDetail(null); openEdit(cc); }}><Pencil className="h-4 w-4 mr-1" /> Edit customer</Button>
              </div>
            )}
          </div>
        )}
      </FormDialog>

      {/* Revoke consent confirmation */}
      <ConfirmDialog
        open={!!revokeType}
        onOpenChange={(o) => { if (!o) setRevokeType(null); }}
        title="Revoke consent?"
        description={revokeType ? `${CONSENT_META[revokeType]?.title ?? revokeType} consent will be revoked with a timestamp. ${revokeType === 'JOURNEY' ? 'The customer will be marked as opted out of the journey.' : ''}` : ''}
        confirmLabel="Revoke consent"
        destructive
        onConfirm={async () => {
          if (revokeType) await setConsent(revokeType, false);
          setRevokeType(null);
        }}
      />
    </div>
  );
}
