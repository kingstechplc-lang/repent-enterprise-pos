'use client';
// Repent Enterprise — storefronts & shops: each branch can operate several
// independent physical shops (e.g. Tepa Provisions Shop, Tepa Books & Stationery,
// Tepa Baby & Mothercare). Every shop owns its catalog (categories), its stock
// locations (stocking INTO the shop), its tills and its staff. Shop-bound
// cashiers only ever see their own shop; super admins monitor and manage them all.
// Developed and Powered by KINGSTECH PLC.
import React, { useEffect, useMemo, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, useList, FormDialog, Field, ConfirmDialog,
  formatDate, Badge2, Money, StatCard, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  ShoppingBag, Plus, Pencil, GitMerge, Power, Store, Users, Boxes, Wallet, CreditCard, Layers,
} from 'lucide-react';

type ShopRow = {
  id: string; code: string; name: string; isActive: boolean;
  receiptPrinting: 'DIRECT' | 'CENTRAL';
  branchId: string; branchName: string;
  categoryIds: string[]; categoryNames: string[];
  staffCount: number; locationCount: number; registerCount: number;
  salesToday: number; sales30d: number; transactions30d: number;
  stockValue: number; createdAt: string;
};

type BranchOpt = { id: string; name: string };
type CategoryOpt = { id: string; name: string; productCount: number };

function useOptions<T>(path: string | null) {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    if (!path) return;
    let cancel = false;
    apiGet<{ items: T[] }>(path)
      .then((d) => { if (!cancel) setItems(d.items ?? []); })
      .catch(() => { if (!cancel) setItems([]); });
    return () => { cancel = true; };
  }, [path]);
  return items;
}

// =====================================================================
// Create / edit dialog
// =====================================================================

function ShopFormDialog({ open, onOpenChange, editing, branches, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  editing: ShopRow | null; branches: BranchOpt[]; onSaved: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const categories = useOptions<CategoryOpt>('/api/users/categories');
  const canManage = can(user, 'storefronts.manage');

  const [branchId, setBranchId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [receiptPrinting, setReceiptPrinting] = useState<'DIRECT' | 'CENTRAL'>('DIRECT');
  const [allCats, setAllCats] = useState(true);
  const [cats, setCats] = useState<Set<string>>(new Set());
  const [provisionLocation, setProvisionLocation] = useState(true);
  const [provisionRegister, setProvisionRegister] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setBranchId(editing.branchId);
      setCode(editing.code);
      setName(editing.name);
      setReceiptPrinting(editing.receiptPrinting);
      setAllCats(editing.categoryIds.length === 0);
      setCats(new Set(editing.categoryIds));
      setProvisionLocation(true); setProvisionRegister(true);
    } else {
      setBranchId(user?.branchId ?? branches[0]?.id ?? '');
      setCode(''); setName('');
      setReceiptPrinting('DIRECT');
      setAllCats(false); setCats(new Set());
      setProvisionLocation(true); setProvisionRegister(true);
    }
  }, [open, editing, branches, user?.branchId]);

  const toggleCat = (id: string) => {
    setCats((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (busy) return;
    if (!branchId) { toast({ title: 'Select a branch', variant: 'destructive' }); return; }
    if (code.trim().length < 2 || name.trim().length < 2) {
      toast({ title: 'Code and name are required', variant: 'destructive' }); return;
    }
    if (!allCats && cats.size === 0) {
      toast({ title: 'Select at least one category', description: 'Or switch to “All products”.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await apiPatch(`/api/storefronts/${editing.id}`, {
          ...(name !== editing.name ? { name: name.trim() } : {}),
          ...(code !== editing.code ? { code: code.trim().toUpperCase() } : {}),
          ...(receiptPrinting !== editing.receiptPrinting ? { receiptPrinting } : {}),
          categoryIds: allCats ? [] : [...cats],
        });
        toast({ title: 'Shop updated', description: `${name.trim()} saved. Cashiers see the new catalog on their next POS load.` });
      } else {
        await apiPost('/api/storefronts', {
          branchId, code: code.trim().toUpperCase(), name: name.trim(),
          receiptPrinting,
          categoryIds: allCats ? [] : [...cats],
          provisionLocation, provisionRegister,
        });
        toast({
          title: 'Shop created',
          description: `${name.trim()} is ready${provisionLocation || provisionRegister ? ' — its sales floor and till were set up automatically' : ''}. Stock it via transfers or goods receipts.`,
        });
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not save shop', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange}
      size="xl"
      icon={<ShoppingBag className="h-5 w-5" />}
      title={editing ? `Edit ${editing.name}` : 'New shop (storefront)'}
      description={editing
        ? 'Category changes take effect on the next POS load for this shop\'s cashiers.'
        : 'A shop is a physical storefront within a branch — e.g. the Tepa Provisions Shop. Its cashiers only see its categories, its stock and its till.'}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !canManage}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create shop'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Branch" required hint="The shop lives inside this branch.">
            <Select value={branchId || undefined} onValueChange={setBranchId} disabled={!!editing}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select a branch" /></SelectTrigger>
              <SelectContent>
                {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Shop code" required hint="Short code, e.g. TEP-PROV. Used on its stock locations.">
            <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="TEP-PROV" maxLength={24} className="uppercase" disabled={!!editing && code !== editing.code} />
          </Field>
        </div>
        <Field label="Shop name" required hint="Shown to cashiers and on shop reports — e.g. “Tepa Provisions Shop”.">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tepa Provisions Shop" maxLength={120} />
        </Field>

        {/* Receipt printing — own thermal printer or the central queue */}
        <Field
          label="Receipt printing"
          hint="Shops without their own thermal printer queue every receipt in the Receipt Print Center, so the main shop can print them in one batch — switch back once a printer is connected."
        >
          <Select value={receiptPrinting} onValueChange={(v) => setReceiptPrinting(v === 'CENTRAL' ? 'CENTRAL' : 'DIRECT')}>
            <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="DIRECT">Own thermal printer — print at the till</SelectItem>
              <SelectItem value="CENTRAL">No printer — queue for the main shop to print</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        {/* Catalog — which categories this shop sells */}
        <div className="rounded-lg border p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5"><Layers className="h-3.5 w-3.5 text-gold-600" />Shop catalog</Label>
              <p className="text-xs text-muted-foreground mt-0.5">Only products in these categories can be sold at this shop — the shop&rsquo;s cashiers see nothing else at the POS.</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-xs font-medium ${allCats ? 'text-emerald-700' : 'text-gold-700'}`}>{allCats ? 'All products' : `${cats.size} categor${cats.size === 1 ? 'y' : 'ies'}`}</span>
              <Switch checked={allCats} onCheckedChange={setAllCats} aria-label="Sell all products" />
            </div>
          </div>
          {!allCats && (
            categories.length === 0 ? (
              <p className="text-xs text-amber-700">Category list unavailable right now — try again in a moment.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1" style={{ scrollbarWidth: 'thin' }}>
                {categories.map((c) => {
                  const checked = cats.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center gap-2 rounded-md border px-2.5 py-2 cursor-pointer transition-colors ${checked ? 'border-gold-500/60 bg-gold-500/10' : 'hover:bg-muted/50'}`}
                    >
                      <Checkbox checked={checked} onCheckedChange={() => toggleCat(c.id)} aria-label={`Category ${c.name}`} />
                      <span className="text-sm min-w-0 truncate">{c.name}</span>
                      <span className="ml-auto text-[11px] text-muted-foreground shrink-0">{c.productCount}</span>
                    </label>
                  );
                })}
              </div>
            )
          )}
        </div>

        {!editing && (
          <div className="rounded-lg border p-3 space-y-3">
            <p className="text-sm font-medium flex items-center gap-1.5"><Store className="h-3.5 w-3.5 text-gold-600" />Set up automatically</p>
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm">Create the shop&rsquo;s sales floor <span className="text-muted-foreground">(stock location — stock goods INTO the shop via transfers or goods receipts)</span></span>
              <Switch checked={provisionLocation} onCheckedChange={setProvisionLocation} aria-label="Create sales floor" />
            </label>
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm">Create the shop&rsquo;s first till <span className="text-muted-foreground">(register for the POS)</span></span>
              <Switch checked={provisionRegister} onCheckedChange={setProvisionRegister} aria-label="Create till" />
            </label>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Merge dialog
// =====================================================================

function MergeDialog({ shop, shops, onDone }: { shop: ShopRow | null; shops: ShopRow[]; onDone: () => void }) {
  const { toast } = useToast();
  const [targetId, setTargetId] = useState('');
  const [busy, setBusy] = useState(false);
  const targets = shops.filter((s) => s.isActive && s.id !== shop?.id);

  useEffect(() => { if (shop) setTargetId(''); }, [shop]);

  const target = targets.find((s) => s.id === targetId) ?? null;

  const submit = async () => {
    if (!shop || !target || busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ moved: { staff: number; locations: number; registers: number; sales: number } }>(`/api/storefronts/${shop.id}/merge`, { targetId });
      toast({
        title: `${shop.name} merged into ${target.name}`,
        description: `Moved ${res.moved.staff} staff, ${res.moved.locations} stock location(s), ${res.moved.registers} till(s) and re-attributed ${res.moved.sales} sale(s).`,
      });
      onDone();
    } catch (err) {
      toast({ title: 'Could not merge shops', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!shop} onOpenChange={(o) => { if (!o) onDone(); }}
      size="md"
      tone="gold"
      icon={<GitMerge className="h-5 w-5" />}
      title={shop ? `Merge ${shop.name}` : 'Merge shop'}
      description="Shops evolve — two may combine into one. Everything moves to the shop you choose; the source shop is deactivated."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onDone} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || !targetId} className="bg-gold-600 hover:bg-gold-700 text-white">{busy ? 'Merging…' : `Merge into ${target?.name ?? '…'}`}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Merge into" required hint="The shop that keeps operating.">
          <Select value={targetId || undefined} onValueChange={setTargetId}>
            <SelectTrigger className="bg-background"><SelectValue placeholder="Choose the surviving shop" /></SelectTrigger>
            <SelectContent>
              {targets.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">No other active shops available.</p>}
              {targets.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} · {s.branchName}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        {shop && (
          <div className="rounded-lg border border-gold-300 bg-gold-50/60 p-3 text-sm space-y-1.5">
            <p className="font-medium text-gold-900">What moves{target ? ` to ${target.name}` : ''}:</p>
            <ul className="text-muted-foreground space-y-1">
              <li className="flex items-center gap-2"><Users className="h-3.5 w-3.5" /> {shop.staffCount} assigned staff member{shop.staffCount === 1 ? '' : 's'}</li>
              <li className="flex items-center gap-2"><Boxes className="h-3.5 w-3.5" /> {shop.locationCount} stock location{shop.locationCount === 1 ? '' : 's'} (with all their stock)</li>
              <li className="flex items-center gap-2"><CreditCard className="h-3.5 w-3.5" /> {shop.registerCount} till{shop.registerCount === 1 ? '' : 's'}</li>
              <li className="flex items-center gap-2"><Wallet className="h-3.5 w-3.5" /> All past sales are re-attributed so reports stay continuous</li>
            </ul>
            <p className="text-amber-800 pt-1">This cannot be undone. Close any open register sessions on {shop.name}&rsquo;s tills first.</p>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

// =====================================================================
// Module
// =====================================================================

export default function StorefrontsModule() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'storefronts.manage');
  const list = useList<ShopRow>('/api/storefronts', { includeInactive: 'true' });
  const branches = useOptions<BranchOpt>('/api/branches');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ShopRow | null>(null);
  const [merging, setMerging] = useState<ShopRow | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<ShopRow | null>(null);
  const shopBound = !!user?.storefrontId;

  const activeShops = list.items.filter((s) => s.isActive);

  const toggleActive = async (s: ShopRow) => {
    try {
      if (s.isActive) {
        await apiPatch(`/api/storefronts/${s.id}`, { isActive: false });
        toast({ title: `${s.name} deactivated`, description: 'It no longer appears in shop selectors; its staff must be reassigned before it can be fully retired (use Merge).' });
      } else {
        await apiPatch(`/api/storefronts/${s.id}`, { isActive: true });
        toast({ title: `${s.name} reactivated` });
      }
      setConfirmToggle(null);
      list.refresh();
    } catch (err) {
      toast({ title: 'Could not change status', description: errorMessage(err), variant: 'destructive' });
    }
  };

  const columns: Column<ShopRow>[] = [
    {
      key: 'shop',
      header: 'Shop',
      render: (s) => (
        <div className="min-w-0">
          <p className="font-medium flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-gold-600 shrink-0" aria-hidden />
            <span className="truncate">{s.name}</span>
          </p>
          <p className="text-xs text-muted-foreground">{s.code} · created {formatDate(s.createdAt, false)}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', className: 'hidden md:table-cell', render: (s) => <span className="text-sm">{s.branchName}</span> },
    {
      key: 'receipts',
      header: 'Receipts',
      className: 'hidden xl:table-cell',
      render: (s) => s.receiptPrinting === 'CENTRAL'
        ? <Badge2 tone="gold">Central queue</Badge2>
        : <Badge2 tone="slate">Print at shop</Badge2>,
    },
    {
      key: 'categories',
      header: 'Catalog',
      className: 'hidden lg:table-cell max-w-[280px]',
      render: (s) => s.categoryNames.length === 0
        ? <Badge2 tone="green">All products</Badge2>
        : (
          <div className="flex flex-wrap gap-1">
            {s.categoryNames.slice(0, 3).map((n) => <Badge2 key={n} tone="gold">{n}</Badge2>)}
            {s.categoryNames.length > 3 && <Badge2 tone="slate">+{s.categoryNames.length - 3} more</Badge2>}
          </div>
        ),
    },
    {
      key: 'staff',
      header: 'Staff',
      render: (s) => (
        <span className="inline-flex items-center gap-1.5 text-sm tabular-nums">
          <Users className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />{s.staffCount}
          <span className="text-muted-foreground hidden xl:inline">· <Boxes className="inline h-3 w-3" aria-hidden /> {s.locationCount} loc · {s.registerCount} till{s.registerCount === 1 ? '' : 's'}</span>
        </span>
      ),
    },
    { key: 'stock', header: 'Stock value', className: 'hidden sm:table-cell text-right', render: (s) => <span className="tabular-nums text-sm"><Money minor={s.stockValue} /></span> },
    {
      key: 'sales',
      header: 'Sales (30d)',
      className: 'text-right',
      render: (s) => (
        <div className="text-right">
          <p className="tabular-nums text-sm font-medium"><Money minor={s.sales30d} /></p>
          <p className="text-xs text-muted-foreground">{s.transactions30d} tx · today <Money minor={s.salesToday} /></p>
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (s) => <Badge2 tone={s.isActive ? 'green' : 'rose'}>{s.isActive ? 'Active' : 'Inactive'}</Badge2> },
  ];

  const totals = useMemo(() => ({
    shops: activeShops.length,
    salesToday: activeShops.reduce((sum, s) => sum + s.salesToday, 0),
    sales30d: activeShops.reduce((sum, s) => sum + s.sales30d, 0),
    stockValue: list.items.reduce((sum, s) => sum + s.stockValue, 0),
  }), [list.items, activeShops]);

  return (
    <div>
      <PageHeader
        title="Storefronts & Shops"
        description={shopBound
          ? `You are assigned to ${user?.storefrontName ?? 'your shop'}. Ask a manager to change your assignment.`
          : 'Run several independent shops from one branch — each with its own catalog, stock, tills and cashiers. Stock them via transfers or goods receipts; merge them whenever the business evolves.'}
        actions={canManage && !shopBound ? (
          <Button onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus className="h-4 w-4 mr-1" /> New shop
          </Button>
        ) : undefined}
      />

      <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <StatCard title="Active Shops" value={totals.shops} sub={`${list.items.length} total`} icon={<ShoppingBag className="h-5 w-5" />} tone="navy" />
        <StatCard title="Sales Today (shops)" value={<Money minor={totals.salesToday} />} sub="across all shops" icon={<Wallet className="h-5 w-5" />} tone="gold" />
        <StatCard title="Sales — 30 Days" value={<Money minor={totals.sales30d} />} sub="shop-attributed" icon={<CreditCard className="h-5 w-5" />} tone="green" />
        <StatCard title="Stock in Shops" value={<Money minor={totals.stockValue} />} sub="at cost, in shop locations" icon={<Boxes className="h-5 w-5" />} tone="teal" />
      </div>

      <DataTable
        columns={columns}
        rows={list.items} disablePagination pagination={list.pagination}
        loading={list.loading}
        empty={list.error
          ? <p className="text-sm text-rose-700 p-4">{list.error}</p>
          : undefined}
        onRowClick={canManage ? (s) => { setEditing(s); setDialogOpen(true); } : undefined}
      />

      <ShopFormDialog
        open={dialogOpen} onOpenChange={setDialogOpen}
        editing={editing} branches={branches}
        onSaved={() => list.refresh()}
      />

      <MergeDialog
        shop={merging}
        shops={list.items}
        onDone={() => { setMerging(null); list.refresh(); }}
      />

      <ConfirmDialog
        open={!!confirmToggle}
        onOpenChange={(o) => { if (!o) setConfirmToggle(null); }}
        title={confirmToggle?.isActive ? `Deactivate ${confirmToggle.name}?` : `Reactivate ${confirmToggle?.name}?`}
        description={confirmToggle?.isActive
          ? `The shop stops appearing in shop selectors and its tills close for new sessions. Its staff must be reassigned first — the system will refuse otherwise. ${confirmToggle.staffCount} staff · ${confirmToggle.locationCount} locations · ${confirmToggle.registerCount} tills.`
          : 'The shop becomes selectable again for staff assignment and POS context.'}
        confirmLabel={confirmToggle?.isActive ? 'Deactivate' : 'Reactivate'}
        destructive={!!confirmToggle?.isActive}
        onConfirm={() => { if (confirmToggle) void toggleActive(confirmToggle); }}
      />

      {canManage && !shopBound && list.items.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>Shop actions:</span>
          {list.items.filter((s) => s.isActive).map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1 rounded-full border bg-card pl-2.5 py-1">
              <ShoppingBag className="h-3 w-3 text-gold-600" aria-hidden />
              <span className="text-xs font-medium">{s.name}</span>
              <button
                className="rounded-full p-1 hover:bg-muted transition-colors"
                title={`Edit ${s.name}`}
                aria-label={`Edit ${s.name}`}
                onClick={() => { setEditing(s); setDialogOpen(true); }}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                className="rounded-full p-1 hover:bg-muted transition-colors"
                title={`Merge ${s.name} into another shop`}
                aria-label={`Merge ${s.name}`}
                onClick={() => setMerging(s)}
              >
                <GitMerge className="h-3.5 w-3.5" />
              </button>
              <button
                className="rounded-full p-1 hover:bg-muted transition-colors"
                title={s.isActive ? `Deactivate ${s.name}` : `Reactivate ${s.name}`}
                aria-label={s.isActive ? `Deactivate ${s.name}` : `Reactivate ${s.name}`}
                onClick={() => setConfirmToggle(s)}
              >
                <Power className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
