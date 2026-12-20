'use client';
// Repent Enterprise — promotions & bundles (Marketing).
// Promotions: PERCENT (basis points) or FIXED (pesewas) discounts scoped to the
// whole catalog, a category or a single product, with optional branch, quantity
// minimum and validity window. Bundles: component kits priced as one unit;
// component stock is depleted at sale time (no separate bundle stock).
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPatch, apiPost, errorMessage, qs } from '@/lib/api-client';
import { useApp, can } from '../app/store';
import {
  PageHeader, DataTable, Money, MoneyInput, useList, FormDialog, Field,
  ConfirmDialog, formatDate, Badge2, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { Gift, Plus, Power, Pencil, Trash2, PackageSearch } from 'lucide-react';

// ---------- types (mirror API responses) ----------

type Promotion = {
  id: string; name: string; description: string | null;
  type: 'PERCENT' | 'FIXED'; value: number;
  scope: 'ALL' | 'CATEGORY' | 'PRODUCT';
  categoryId: string | null; categoryName: string | null;
  productId: string | null; productName: string | null; productSku: string | null;
  minQty: number; branchId: string | null; branchName: string | null;
  startsAt: string | null; endsAt: string | null;
  isActive: boolean; schedule: string; createdAt: string;
};

type BundleComponent = {
  id: string; productId: string; productName: string; sku: string; qty: number;
  costPrice: number; retailPrice: number; productActive: boolean;
};

type Bundle = {
  id: string; name: string; sku: string | null; price: number; description: string | null;
  hasOwnStock: boolean; isActive: boolean; componentCount: number;
  components: BundleComponent[]; componentCost: number; componentRetail: number;
  margin: number; marginBp: number | null;
};

type BranchOpt = { id: string; code: string; name: string };
type CategoryOpt = { id: string; name: string; parentName: string | null; isActive: boolean };
type ProductOpt = { id: string; name: string; sku: string; costPrice: number; retailPrice: number };

// ---------- helpers ----------

function promoValueText(p: Promotion): string {
  return p.type === 'PERCENT' ? `${(p.value / 100).toFixed(p.value % 100 === 0 ? 0 : 2)}%` : '';
}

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

/** Debounced product search for the bundle component editor. */
function useProductSearch(q: string) {
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ items: ProductOpt[] }>(`/api/products${qs({ pageSize: 200, active: 'true', q })}`);
      setProducts(d.items ?? []);
    } catch {
      setProducts([]);
    } finally {
      setLoading(false);
    }
  }, [q]);
  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 300);
    return () => { clearTimeout(t); };
  }, [load]);
  return { products, loading };
}

/** Percent input working in basis points. Displays percent units. */
function PercentInput({ value, onChange, id }: { value: number; onChange: (bp: number) => void; id?: string }) {
  const [text, setText] = useState(value ? String(value / 100) : '');
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setText(value ? String(value / 100) : '');
  }
  return (
    <Input
      id={id} inputMode="decimal" placeholder="e.g. 5 (means 5%)"
      value={text}
      onChange={(e) => { setText(e.target.value); onChange(Math.round((parseFloat(e.target.value) || 0) * 100)); }}
    />
  );
}

// =====================================================================
// Promotions tab
// =====================================================================

function PromotionFormDialog({ open, onOpenChange, editing, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  editing: Promotion | null; onSaved: () => void;
}) {
  const { toast } = useToast();
  const branches = useOptions<BranchOpt>('/api/branches');
  const categories = useOptions<CategoryOpt>('/api/categories');
  const [productQ, setProductQ] = useState('');
  const { products, loading: productsLoading } = useProductSearch(productQ);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [value, setValue] = useState(500);
  const [scope, setScope] = useState<'ALL' | 'CATEGORY' | 'PRODUCT'>('ALL');
  const [categoryId, setCategoryId] = useState('');
  const [productId, setProductId] = useState('');
  const [minQty, setMinQty] = useState(1);
  const [branchId, setBranchId] = useState('all');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setDescription(editing.description ?? '');
      setType(editing.type);
      setValue(editing.value);
      setScope(editing.scope);
      setCategoryId(editing.categoryId ?? '');
      setProductId(editing.productId ?? '');
      setMinQty(editing.minQty);
      setBranchId(editing.branchId ?? 'all');
      setStartsAt(editing.startsAt ? editing.startsAt.slice(0, 10) : '');
      setEndsAt(editing.endsAt ? editing.endsAt.slice(0, 10) : '');
      setIsActive(editing.isActive);
    } else {
      setName(''); setDescription(''); setType('PERCENT'); setValue(500); setScope('ALL');
      setCategoryId(''); setProductId(''); setMinQty(1); setBranchId('all');
      setStartsAt(''); setEndsAt(''); setIsActive(true);
    }
    setProductQ('');
     
  }, [open, editing]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name, description: description || null, type, value,
        scope, minQty,
        categoryId: scope === 'CATEGORY' ? categoryId : null,
        productId: scope === 'PRODUCT' ? productId : null,
        branchId: branchId === 'all' ? null : branchId,
        startsAt: startsAt || null, endsAt: endsAt || null,
        isActive,
      };
      if (editing) {
        await apiPatch(`/api/promotions/${editing.id}`, payload);
        toast({ title: 'Promotion updated', description: `${name} saved.` });
      } else {
        await apiPost('/api/promotions', payload);
        toast({ title: 'Promotion created', description: `${name} is now ${isActive ? 'active' : 'saved as inactive'}.` });
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not save promotion', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} wide
      title={editing ? 'Edit promotion' : 'New promotion'}
      description="Percent discounts are entered as percentages; fixed discounts as cedi amounts."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create promotion'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rice Week 5% Off" maxLength={120} />
        </Field>
        <Field label="Description">
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional note shown to staff" maxLength={500} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Discount type" required>
            <Select value={type} onValueChange={(v: 'PERCENT' | 'FIXED') => { setType(v); setValue(v === 'PERCENT' ? 500 : 500); }}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="PERCENT">Percentage off</SelectItem>
                <SelectItem value="FIXED">Fixed amount off</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={type === 'PERCENT' ? 'Percent off' : 'Amount off'} required hint={type === 'PERCENT' ? 'Maximum 100%.' : undefined}>
            {type === 'PERCENT'
              ? <PercentInput value={value} onChange={setValue} />
              : <MoneyInput value={value} onChange={setValue} />}
          </Field>
        </div>
        <Field label="Applies to" required>
          <Select value={scope} onValueChange={(v: 'ALL' | 'CATEGORY' | 'PRODUCT') => setScope(v)}>
            <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All products</SelectItem>
              <SelectItem value="CATEGORY">A category</SelectItem>
              <SelectItem value="PRODUCT">A single product</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {scope === 'CATEGORY' && (
          <Field label="Category" required>
            <Select value={categoryId || undefined} onValueChange={setCategoryId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select a category" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.parentName ? `${c.parentName} › ${c.name}` : c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {scope === 'PRODUCT' && (
          <Field label="Product" required>
            <div className="space-y-2">
              <Input value={productQ} onChange={(e) => setProductQ(e.target.value)} placeholder="Search products by name or SKU…" />
              {productsLoading && <p className="text-xs text-muted-foreground">Searching…</p>}
              <Select value={productId || undefined} onValueChange={setProductId}>
                <SelectTrigger className="bg-background"><SelectValue placeholder={products.length === 0 ? 'No products match' : 'Select a product'} /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name} ({p.sku})</SelectItem>)}
                </SelectContent>
              </Select>
              {productId && (
                <p className="text-xs text-muted-foreground">
                  Selected: {products.find((p) => p.id === productId)?.name ?? 'previously saved product'}
                </p>
              )}
            </div>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label="Minimum quantity" required hint="Promotion applies from this quantity upward.">
            <Input type="number" min={1} max={1000} value={minQty} onChange={(e) => setMinQty(Math.max(1, parseInt(e.target.value, 10) || 1))} />
          </Field>
          <Field label="Branch" hint="Restrict to one branch or apply everywhere.">
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All branches</SelectItem>
                {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Starts (optional)">
            <Input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>
          <Field label="Ends (optional)">
            <Input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </Field>
        </div>
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="promo-active">Active</Label>
            <p className="text-xs text-muted-foreground">Inactive promotions are ignored at the POS.</p>
          </div>
          <Switch id="promo-active" checked={isActive} onCheckedChange={setIsActive} />
        </div>
      </div>
    </FormDialog>
  );
}

function PromotionsTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'promotions.manage');
  // 'true' | 'false' | 'all' — sent as the `active` query param; 'all' omits the filter.
  // NOTE: SelectItem values must never be empty strings (Radix Select throws on
  // SelectItem value="" at render time — crashed this module on load).
  const [activeFilter, setActiveFilter] = useState<'true' | 'false' | 'all'>('true');
  const list = useList<Promotion>('/api/promotions', { active: activeFilter === 'all' ? undefined : activeFilter }, [activeFilter]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Promotion | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Promotion | null>(null);

  const toggleActive = async (p: Promotion) => {
    try {
      await apiPatch(`/api/promotions/${p.id}`, { isActive: !p.isActive });
      toast({ title: p.isActive ? 'Promotion deactivated' : 'Promotion activated', description: p.name });
      list.refresh();
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setConfirmToggle(null);
    }
  };

  const columns: Column<Promotion>[] = [
    { key: 'name', header: 'Promotion', render: (p) => (
      <div className="min-w-0">
        <p className="font-medium truncate">{p.name}</p>
        {p.description && <p className="text-xs text-muted-foreground truncate max-w-[220px]">{p.description}</p>}
      </div>
    ) },
    { key: 'value', header: 'Discount', render: (p) => p.type === 'PERCENT' ? <Badge2 tone="green">{promoValueText(p)} off</Badge2> : <span className="tabular-nums"><Money minor={p.value} /> off</span> },
    { key: 'scope', header: 'Scope', render: (p) => (
      <span className="text-sm">
        {p.scope === 'ALL' ? 'All products' : p.scope === 'CATEGORY' ? (p.categoryName ?? 'Category') : (p.productName ?? 'Product')}
        {p.minQty > 1 && <span className="text-muted-foreground"> · min {p.minQty}</span>}
      </span>
    ) },
    { key: 'validity', header: 'Validity', className: 'hidden md:table-cell', render: (p) => (
      <span className="text-sm text-muted-foreground">
        {p.startsAt ? formatDate(p.startsAt, false) : '—'} → {p.endsAt ? formatDate(p.endsAt, false) : 'no end'}
      </span>
    ) },
    { key: 'branch', header: 'Branch', className: 'hidden lg:table-cell', render: (p) => (
      <span className="flex flex-wrap items-center gap-1 text-sm">
        {p.branchName ?? <span className="text-muted-foreground">All branches</span>}
        {!p.branchId ? <Badge2 tone="sky">online shop</Badge2> : null}
      </span>
    ) },
    { key: 'status', header: 'Status', render: (p) => (
      <div className="flex items-center gap-1.5 flex-wrap">
        {p.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="slate">inactive</Badge2>}
        {p.isActive && p.schedule === 'SCHEDULED' && <Badge2 tone="sky">scheduled</Badge2>}
        {p.isActive && p.schedule === 'ENDED' && <Badge2 tone="amber">window ended</Badge2>}
      </div>
    ) },
    { key: 'actions', header: '', className: 'text-right', render: (p) => canManage ? (
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <Button variant="ghost" size="icon" aria-label="Edit promotion" onClick={() => { setEditing(p); setDialogOpen(true); }}>
          <Pencil className="h-4 w-4" />
        </Button>
        {p.isActive ? (
          <Button variant="ghost" size="icon" aria-label="Deactivate promotion" onClick={() => setConfirmToggle(p)}>
            <Power className="h-4 w-4 text-rose-600" />
          </Button>
        ) : (
          <Button variant="ghost" size="icon" aria-label="Activate promotion" onClick={() => void toggleActive(p)}>
            <Power className="h-4 w-4 text-emerald-600" />
          </Button>
        )}
      </div>
    ) : null },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <Select value={activeFilter} onValueChange={(v) => setActiveFilter(v as 'true' | 'false' | 'all')}>
          <SelectTrigger className="w-full sm:w-[180px] bg-background" aria-label="Status filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="true">Active only</SelectItem>
            <SelectItem value="false">Inactive only</SelectItem>
            <SelectItem value="all">All promotions</SelectItem>
          </SelectContent>
        </Select>
        {canManage && (
          <Button onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus className="h-4 w-4 mr-1" /> New promotion
          </Button>
        )}
      </div>

      <DataTable
        columns={columns} rows={list.items} disablePagination pagination={list.pagination} loading={list.loading}
        empty={<div className="flex flex-col items-center justify-center py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <Gift className="h-10 w-10 text-muted-foreground/50 mb-3" />
          <p className="font-medium">No promotions yet</p>
          <p className="text-sm text-muted-foreground mt-1 max-w-sm">Create a discount to promote selected products, a category or the whole catalog.</p>
          {canManage && <Button className="mt-4" onClick={() => { setEditing(null); setDialogOpen(true); }}><Plus className="h-4 w-4 mr-1" /> New promotion</Button>}
        </div>}
      />

      <PromotionFormDialog
        open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSaved={() => list.refresh()}
      />

      <ConfirmDialog
        open={!!confirmToggle} onOpenChange={(o) => !o && setConfirmToggle(null)}
        title="Deactivate promotion?"
        description={confirmToggle ? `"${confirmToggle.name}" will stop applying at the POS immediately. It stays in the register for reactivation.` : ''}
        confirmLabel="Deactivate" destructive
        onConfirm={() => confirmToggle ? toggleActive(confirmToggle) : Promise.resolve()}
      />
    </div>
  );
}

// =====================================================================
// Bundles tab
// =====================================================================

type ComponentDraft = { productId: string; productName: string; sku: string; costPrice: number; qty: number };

function BundleFormDialog({ open, onOpenChange, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState(0);
  const [description, setDescription] = useState('');
  const [components, setComponents] = useState<ComponentDraft[]>([]);
  const [productQ, setProductQ] = useState('');
  const { products, loading } = useProductSearch(productQ);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setName(''); setSku(''); setPrice(0); setDescription(''); setComponents([]); setProductQ('');
    }
  }, [open]);

  const componentCost = useMemo(() => components.reduce((s, c) => s + c.qty * c.costPrice, 0), [components]);
  const margin = price - componentCost;

  const addComponent = (p: ProductOpt) => {
    setComponents((prev) => prev.some((c) => c.productId === p.id)
      ? prev
      : [...prev, { productId: p.id, productName: p.name, sku: p.sku, costPrice: p.costPrice, qty: 1 }]);
  };

  const submit = async () => {
    if (busy) return;
    if (components.length === 0) {
      toast({ title: 'Add at least one component', description: 'A bundle is assembled from component products.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPost('/api/bundles', {
        name, sku: sku || null, price, description: description || null, hasOwnStock: false,
        components: components.map((c) => ({ productId: c.productId, qty: c.qty })),
      });
      toast({ title: 'Bundle created', description: `${name} — component stock will be depleted when it sells.` });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not create bundle', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open} onOpenChange={onOpenChange} size="xl"
      title="New bundle"
      description="Bundle stock is not tracked separately — selling one bundle depletes each component's stock at sale time."
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || components.length === 0}>{busy ? 'Creating…' : 'Create bundle'}</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid sm:grid-cols-3 gap-4">
          <Field label="Bundle name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kitchen Starter Pack" maxLength={120} />
          </Field>
          <Field label="SKU (optional)" hint="Must be unique across products and bundles.">
            <Input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="BND-…" maxLength={64} />
          </Field>
          <Field label="Bundle price" required>
            <MoneyInput value={price} onChange={setPrice} />
          </Field>
        </div>
        <Field label="Description">
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" maxLength={500} />
        </Field>

        <div className="space-y-2">
          <Label>Components <span className="text-rose-600">*</span></Label>
          <div className="relative">
            <PackageSearch className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="pl-8" value={productQ} onChange={(e) => setProductQ(e.target.value)} placeholder="Search products to add…" />
          </div>
          {loading && <p className="text-xs text-muted-foreground">Searching…</p>}
          {!loading && productQ && products.length > 0 && (
            <div className="border rounded-lg divide-y max-h-40 overflow-y-auto bg-card">
              {products.slice(0, 8).map((p) => (
                <button key={p.id} type="button" className="w-full flex items-center justify-between px-3 py-2 text-sm text-left hover:bg-muted/50"
                  onClick={() => { addComponent(p); setProductQ(''); }}>
                  <span className="truncate">{p.name} <span className="text-muted-foreground">({p.sku})</span></span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">cost <Money minor={p.costPrice} /></span>
                </button>
              ))}
            </div>
          )}
          {components.length === 0 ? (
            <p className="text-xs text-muted-foreground">No components yet — search and click products above to add them.</p>
          ) : (
            <div className="border rounded-lg divide-y">
              {components.map((c) => (
                <div key={c.productId} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{c.productName}</p>
                    <p className="text-xs text-muted-foreground">{c.sku} · cost <Money minor={c.costPrice} /></p>
                  </div>
                  <Input
                    type="number" min={1} max={1000} className="w-20" aria-label={`Quantity for ${c.productName}`}
                    value={c.qty}
                    onChange={(e) => setComponents((prev) => prev.map((x) => x.productId === c.productId
                      ? { ...x, qty: Math.max(1, parseInt(e.target.value, 10) || 1) } : x))}
                  />
                  <Button variant="ghost" size="icon" aria-label={`Remove ${c.productName}`} onClick={() => setComponents((prev) => prev.filter((x) => x.productId !== c.productId))}>
                    <Trash2 className="h-4 w-4 text-rose-600" />
                  </Button>
                </div>
              ))}
              <div className="flex items-center justify-between px-3 py-2 bg-muted/40 text-sm">
                <span className="text-muted-foreground">Component cost</span>
                <span className="font-medium tabular-nums"><Money minor={componentCost} /></span>
              </div>
              <div className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="text-muted-foreground">Margin (price − component cost)</span>
                <span className={`font-semibold tabular-nums ${margin >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}><Money minor={margin} /></span>
              </div>
            </div>
          )}
        </div>
      </div>
    </FormDialog>
  );
}

function BundleEditDialog({ bundle, onOpenChange, onSaved }: {
  bundle: Bundle | null; onOpenChange: (o: boolean) => void; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [price, setPrice] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (bundle) { setName(bundle.name); setPrice(bundle.price); }
  }, [bundle]);

  const submit = async () => {
    if (!bundle || busy) return;
    setBusy(true);
    try {
      await apiPatch(`/api/bundles/${bundle.id}`, { name, price });
      toast({ title: 'Bundle updated', description: name });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast({ title: 'Could not update bundle', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!bundle} onOpenChange={onOpenChange}
      title="Edit bundle"
      description={bundle ? `Components (${bundle.componentCount}) are fixed at creation — deactivate and recreate to change them.` : ''}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </div>
      }
    >
      {bundle && (
        <div className="space-y-4">
          <Field label="Bundle name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Bundle price" required hint={`Component cost: ${'GH₵'} ${(bundle.componentCost / 100).toFixed(2)} · current margin ${'GH₵'} ${(bundle.margin / 100).toFixed(2)}`}>
            <MoneyInput value={price} onChange={setPrice} />
          </Field>
          <div className="rounded-lg border p-3 text-sm space-y-1">
            <p className="font-medium">Components</p>
            {bundle.components.map((c) => (
              <p key={c.id} className="text-muted-foreground">{c.qty}× {c.productName} <span className="text-xs">({c.sku})</span></p>
            ))}
          </div>
        </div>
      )}
    </FormDialog>
  );
}

function BundlesTab() {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'promotions.manage');
  const list = useList<Bundle>('/api/bundles');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Bundle | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Bundle | null>(null);

  const toggleActive = async (b: Bundle) => {
    try {
      await apiPatch(`/api/bundles/${b.id}`, { isActive: !b.isActive });
      toast({ title: b.isActive ? 'Bundle deactivated' : 'Bundle activated', description: b.name });
      list.refresh();
    } catch (err) {
      toast({ title: 'Action failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setConfirmToggle(null);
    }
  };

  const columns: Column<Bundle>[] = [
    { key: 'name', header: 'Bundle', render: (b) => (
      <div className="min-w-0">
        <p className="font-medium truncate">{b.name}</p>
        {b.sku && <p className="text-xs text-muted-foreground">{b.sku}</p>}
      </div>
    ) },
    { key: 'components', header: 'Components', className: 'hidden md:table-cell', render: (b) => (
      <span className="text-sm text-muted-foreground truncate block max-w-[260px]">
        {b.components.map((c) => `${c.qty}× ${c.productName}`).join(' + ')}
      </span>
    ) },
    { key: 'price', header: 'Price', render: (b) => <span className="font-medium tabular-nums"><Money minor={b.price} /></span> },
    { key: 'cost', header: 'Comp. cost', className: 'hidden sm:table-cell', render: (b) => <span className="tabular-nums text-muted-foreground"><Money minor={b.componentCost} /></span> },
    { key: 'margin', header: 'Margin', render: (b) => (
      <span className={`font-semibold tabular-nums ${b.margin > 0 ? 'text-emerald-700' : b.margin < 0 ? 'text-rose-700' : 'text-muted-foreground'}`}>
        <Money minor={b.margin} />
        {b.marginBp !== null && b.componentCost > 0 && <span className="text-xs font-normal"> ({(b.marginBp / 100).toFixed(1)}%)</span>}
      </span>
    ) },
    { key: 'status', header: 'Status', render: (b) => b.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="slate">inactive</Badge2> },
    { key: 'actions', header: '', className: 'text-right', render: (b) => canManage ? (
      <div className="flex items-center justify-end gap-1">
        <Button variant="ghost" size="icon" aria-label="Edit bundle" onClick={() => setEditing(b)}>
          <Pencil className="h-4 w-4" />
        </Button>
        {b.isActive ? (
          <Button variant="ghost" size="icon" aria-label="Deactivate bundle" onClick={() => setConfirmToggle(b)}>
            <Power className="h-4 w-4 text-rose-600" />
          </Button>
        ) : (
          <Button variant="ghost" size="icon" aria-label="Activate bundle" onClick={() => void toggleActive(b)}>
            <Power className="h-4 w-4 text-emerald-600" />
          </Button>
        )}
      </div>
    ) : null },
  ];

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        {canManage && <Button onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New bundle</Button>}
      </div>
      <DataTable
        columns={columns} rows={list.items} disablePagination pagination={list.pagination} loading={list.loading}
        empty={<div className="flex flex-col items-center justify-center py-12 text-center border border-dashed rounded-lg bg-muted/20">
          <PackageSearch className="h-10 w-10 text-muted-foreground/50 mb-3" />
          <p className="font-medium">No bundles yet</p>
          <p className="text-sm text-muted-foreground mt-1 max-w-sm">Combine products into a single priced kit — component stock is depleted when the bundle sells.</p>
          {canManage && <Button className="mt-4" onClick={() => setCreateOpen(true)}><Plus className="h-4 w-4 mr-1" /> New bundle</Button>}
        </div>}
      />
      <BundleFormDialog open={createOpen} onOpenChange={setCreateOpen} onSaved={() => list.refresh()} />
      <BundleEditDialog bundle={editing} onOpenChange={(o) => !o && setEditing(null)} onSaved={() => list.refresh()} />
      <ConfirmDialog
        open={!!confirmToggle} onOpenChange={(o) => !o && setConfirmToggle(null)}
        title="Deactivate bundle?"
        description={confirmToggle ? `"${confirmToggle.name}" will no longer be available. Reactivate any time.` : ''}
        confirmLabel="Deactivate" destructive
        onConfirm={() => confirmToggle ? toggleActive(confirmToggle) : Promise.resolve()}
      />
    </div>
  );
}

// =====================================================================
// Module
// =====================================================================

export default function PromotionsModule() {
  return (
    <div>
      <PageHeader
        title="Promotions & Bundles"
        description="Discounts and product kits applied automatically at the point of sale."
      />
      {/* Task 57 — the online shop honors these promotions: active STOREWIDE
          ones (no branch) also show in the shop's Promotions section and apply
          automatically at online checkout with the same best-per-line math. */}
      <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-[13px] leading-relaxed text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
        <span className="font-bold">Online shop:</span> active storewide promotions (no branch selected) also appear
        in the online shop's <span className="font-semibold">Promotions</span> section and are applied automatically
        at online checkout — the same best-per-line math as the POS. Branch-specific promotions stay in-store only.
      </div>
      <Tabs defaultValue="promotions">
        <TabsList className="mb-3">
          <TabsTrigger value="promotions"><Gift className="h-4 w-4 mr-1.5" />Promotions</TabsTrigger>
          <TabsTrigger value="bundles"><PackageSearch className="h-4 w-4 mr-1.5" />Bundles</TabsTrigger>
        </TabsList>
        <TabsContent value="promotions"><PromotionsTab /></TabsContent>
        <TabsContent value="bundles"><BundlesTab /></TabsContent>
      </Tabs>
    </div>
  );
}
