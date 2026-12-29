'use client';
// Repent Enterprise — Products & Categories module (catalog management).
// Two tabs: Products (list, create/edit, variants, detail with stock + movements)
// and Categories (two-level tree with create/edit/deactivate guards).
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPatch, apiPost, apiUpload, errorMessage } from '@/lib/api-client';
import { CURRENCY_SYMBOL, formatMoney, parseMoney } from '@/lib/money';
import { useApp, can } from '@/components/app/store';
import {
  Badge2, Column, ConfirmDialog, DataTable, EmptyState, Field, FormDialog, Loading, Money,
  PageHeader, SearchInput, formatDate, formatQty, useList,
} from '@/components/app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useToast } from '@/hooks/use-toast';
import { browserPrintHtml, printLabelsRaw, usePrinterConfig } from '@/lib/peripherals/printer';
import { escapeHtml } from '@/lib/peripherals/escape-html';
import { InventorySheetButton } from './inventory-sheet-dialog';
import {
  AlertTriangle, Baby, BookOpen, Boxes, ChevronDown, GitBranch, History, ImagePlus, Layers, Package,
  Pencil, Plus, Power, PowerOff, Printer, Tag, Upload, X,
} from 'lucide-react';

// ============================== types ==============================

type Category = {
  id: string; name: string; description: string | null;
  parentId: string | null; parentName: string | null;
  isActive: boolean; sortOrder: number;
  productCount: number; childCount: number;
};

type TaxCategory = { id: string; name: string; rateBp: number; ratePercent: number; isDefault: boolean; isActive: boolean };

type ProductRow = {
  id: string; sku: string; barcode: string | null; name: string;
  brand: string | null; manufacturer: string | null; unit: string;
  categoryId: string | null; categoryName: string | null; categoryParent: string | null;
  taxCategoryId: string | null; taxCategoryName: string | null; taxRateBp: number | null;
  costPrice?: number | null;
  retailPrice: number; wholesalePrice: number | null;
  trackStock: boolean; trackBatches: boolean; reorderLevel: number; isActive: boolean;
  imageUrl: string | null;
  stockTotal: number; reservedTotal: number; isLowStock: boolean;
};

type Variant = {
  id: string; sku: string; barcode: string | null;
  attributes: Record<string, string>;
  priceOverride: number | null; costOverride?: number | null; isActive: boolean;
};

type Balance = {
  id: string; location: string; code: string; type: string;
  branch: string | null; warehouse: string | null; quantity: number; reserved: number;
};

type Movement = {
  id: string; type: string; quantity: number; balanceAfter: number; reason: string | null;
  refType: string | null; refId: string | null; variantId: string | null;
  location: string; user: string; createdAt: string;
};

type ProductDetail = ProductRow & {
  description: string | null;
  isbn10: string | null; isbn13: string | null; author: string | null; publisher: string | null;
  edition: string | null; publicationYear: string | null; language: string | null;
  sizeLabel: string | null; ageRange: string | null; storageInstructions: string | null; stageTag: string | null;
  createdAt: string; updatedAt: string;
  availableTotal: number;
  variants: Variant[]; balances: Balance[]; movements: Movement[];
};

const STAGE_TAGS: { value: string; label: string }[] = [
  { value: 'antenatal', label: 'Antenatal' },
  { value: 'postnatal', label: 'Postnatal' },
  { value: 'infant', label: 'Infant' },
];

const MOVEMENT_TONE: Record<string, 'green' | 'rose' | 'amber' | 'sky' | 'slate'> = {
  OPENING: 'sky', PURCHASE: 'green', RETURN_IN: 'green', TRANSFER_IN: 'green', REPLENISH: 'green',
  SALE: 'rose', RETURN_OUT: 'rose', TRANSFER_OUT: 'rose', WRITE_OFF: 'rose', DAMAGE: 'rose',
  ADJUSTMENT: 'amber', STOCKTAKE: 'amber',
};

// ============================== helpers ==============================

const clean = (v: string): string | null => (v.trim() === '' ? null : v.trim());
const intOr0 = (v: string): number => {
  const n = parseInt(v.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
};

function categoryPath(p: { categoryName: string | null; categoryParent: string | null }): string {
  if (!p.categoryName) return 'No category';
  return p.categoryParent ? `${p.categoryParent} › ${p.categoryName}` : p.categoryName;
}

/** Money input in minor units that distinguishes "empty" (null) from zero. */
function NullableMoneyInput({ value, onChange, id, placeholder }: {
  value: number | null; onChange: (minor: number | null) => void; id?: string; placeholder?: string;
}) {
  const [text, setText] = useState(value == null ? '' : (value / 100).toString());
  // Sync internal text when the external value changes (e.g. form prefilled after async
  // load) using the render-time adjustment pattern instead of an effect.
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setText(value == null ? '' : (value / 100).toString());
  }
  return (
    <Input
      id={id} inputMode="decimal" placeholder={placeholder ?? '0.00'} value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value.trim() === '' ? null : parseMoney(e.target.value));
      }}
    />
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</p>;
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium truncate">{value}</p>
    </div>
  );
}

function StockCell({ p }: { p: ProductRow }) {
  if (!p.trackStock) return <span className="text-muted-foreground">not tracked</span>;
  if (p.stockTotal <= 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-rose-600" title={`Reorder level: ${p.reorderLevel}`}>
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />{formatQty(p.stockTotal)}
      </span>
    );
  }
  if (p.isLowStock) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-amber-600" title={`At or below reorder level (${p.reorderLevel})`}>
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />{formatQty(p.stockTotal)}
      </span>
    );
  }
  return <span className="tabular-nums">{formatQty(p.stockTotal)}</span>;
}

// ============================== module root ==============================

export default function ProductsModule() {
  const [tab, setTab] = useState('products');
  const cats = useCategories();

  return (
    <div>
      <PageHeader
        title="Products & Categories"
        description="Manage the catalog: products, pricing, variants, stock levels and the category tree."
        actions={<InventorySheetButton />}
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="products" className="gap-1.5"><Package className="h-4 w-4" aria-hidden />Products</TabsTrigger>
          <TabsTrigger value="categories" className="gap-1.5"><Layers className="h-4 w-4" aria-hidden />Categories</TabsTrigger>
        </TabsList>
        <TabsContent value="products">
          <ProductsTab cats={cats.items} reloadCats={cats.reload} />
        </TabsContent>
        <TabsContent value="categories">
          <CategoriesTab cats={cats.items} loading={cats.loading} reload={cats.reload} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function useCategories() {
  const [items, setItems] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try {
      const data = await apiGet<{ items: Category[] }>('/api/categories');
      setItems(data.items ?? []);
    } catch {
      /* keep previous list; table shows stale data rather than nothing */
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { items, loading, reload };
}

// ============================== products tab ==============================

function ProductsTab({ cats, reloadCats }: { cats: Category[]; reloadCats: () => void }) {
  const { user } = useApp();
  const { toast } = useToast();
  const showCost = can(user, 'inventory.view');
  const canCreate = can(user, 'products.create');
  const canUpdate = can(user, 'products.update');

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [activeFilter, setActiveFilter] = useState('all');
  const list = useList<ProductRow>('/api/products', {
    categoryId: categoryFilter === 'all' ? '' : categoryFilter,
    active: activeFilter === 'all' ? '' : activeFilter,
  }, [categoryFilter, activeFilter]);

  // Debounced search (name, SKU or barcode).
  const [search, setSearch] = useState('');
  const { setQ, setPage } = list;
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); setQ(search); }, 300);
    return () => clearTimeout(t);
  }, [search, setQ, setPage]);
  useEffect(() => { setPage(1); }, [categoryFilter, activeFilter, setPage]);

  const [taxCats, setTaxCats] = useState<TaxCategory[]>([]);
  useEffect(() => {
    apiGet<{ items: TaxCategory[] }>('/api/settings/tax-categories')
      .then((d) => setTaxCats(d.items ?? []))
      .catch(() => {});
  }, []);

  // Dialogs
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [variantFor, setVariantFor] = useState<ProductRow | null>(null);

  const openCreate = () => { setEditId(null); setFormOpen(true); };
  const openEdit = (p: { id: string }) => { setEditId(p.id); setFormOpen(true); };
  const [labelTarget, setLabelTarget] = useState<ProductRow | null>(null);

  const columns: Column<ProductRow>[] = useMemo(() => {
    const cols: Column<ProductRow>[] = [
      { key: 'sku', header: 'SKU', render: (r) => <span className="font-mono text-xs text-muted-foreground">{r.sku}</span> },
      {
        key: 'name', header: 'Product',
        render: (r) => (
          <div className="min-w-0 flex items-center gap-2.5">
            {r.imageUrl ? (
              <img src={r.imageUrl} alt="" aria-hidden className="h-9 w-9 shrink-0 rounded-md border object-contain bg-muted/40" loading="lazy" />
            ) : (
              <span className="h-9 w-9 shrink-0 rounded-md border bg-muted/40 flex items-center justify-center" aria-hidden>
                <Package className="h-4 w-4 text-muted-foreground" />
              </span>
            )}
            <div className="min-w-0">
              <p className="font-medium truncate">{r.name}</p>
              {r.barcode && <p className="text-xs text-muted-foreground font-mono">{r.barcode}</p>}
            </div>
          </div>
        ),
      },
      {
        key: 'category', header: 'Category', className: 'hidden md:table-cell',
        render: (r) => (
          r.categoryName
            ? <span className="text-sm">{r.categoryParent && <span className="text-muted-foreground">{r.categoryParent} › </span>}{r.categoryName}</span>
            : <span className="text-muted-foreground">—</span>
        ),
      },
      { key: 'brand', header: 'Brand', className: 'hidden lg:table-cell', render: (r) => r.brand ?? <span className="text-muted-foreground">—</span> },
    ];
    if (showCost) {
      cols.push({ key: 'cost', header: 'Cost', className: 'hidden md:table-cell', render: (r) => <Money minor={r.costPrice ?? 0} /> });
    }
    cols.push(
      { key: 'retail', header: 'Retail', render: (r) => <span className="font-medium"><Money minor={r.retailPrice} /></span> },
      {
        key: 'wholesale', header: 'Wholesale', className: 'hidden sm:table-cell',
        render: (r) => (r.wholesalePrice == null ? <span className="text-muted-foreground">—</span> : <Money minor={r.wholesalePrice} />),
      },
      { key: 'stock', header: 'Stock', render: (r) => <StockCell p={r} /> },
      { key: 'status', header: 'Status', render: (r) => (r.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="slate">inactive</Badge2>) },
    );
    if (canUpdate) {
      cols.push({
        key: 'actions', header: '', className: 'w-24',
        render: (r) => (
          <div className="flex items-center justify-end gap-0.5">
            <Button
              variant="ghost" size="icon" aria-label={`Print labels for ${r.name}`} title="Print labels"
              onClick={(e) => { e.stopPropagation(); setLabelTarget(r); }}
            >
              <Tag className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost" size="icon" aria-label={`Edit ${r.name}`}
              onClick={(e) => { e.stopPropagation(); openEdit(r); }}
            >
              <Pencil className="h-4 w-4" />
            </Button>
          </div>
        ),
      });
    }
    return cols;
  }, [showCost, canUpdate]);

  return (
    <div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-3">
        <div className="flex-1 min-w-0 sm:max-w-xs">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, SKU or barcode…" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-full sm:w-[230px] bg-background" aria-label="Filter by category">
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {cats.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.parentId ? `${c.parentName} › ${c.name}` : c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={activeFilter} onValueChange={setActiveFilter}>
            <SelectTrigger className="w-full sm:w-[140px] bg-background" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="true">Active</SelectItem>
              <SelectItem value="false">Inactive</SelectItem>
            </SelectContent>
          </Select>
          {canCreate && (
            <Button onClick={openCreate} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              <Plus className="h-4 w-4" aria-hidden /> Add Product
            </Button>
          )}
        </div>
      </div>

      {list.error && (
        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">
          {list.error}
        </div>
      )}

      <DataTable
        columns={columns}
        rows={list.items} disablePagination pagination={list.pagination}
        loading={list.loading}
        onRowClick={(r) => setDetailId(r.id)}
        empty={<EmptyState title="No products found" description="Adjust your search or filters, or add a new product to the catalog." action={canCreate ? (
          <Button onClick={openCreate} className="bg-emerald-600 hover:bg-emerald-700 text-white"><Plus className="h-4 w-4" aria-hidden /> Add Product</Button>
        ) : undefined} />}
      />

      <ProductFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editId={editId}
        cats={cats}
        taxCats={taxCats}
        showCost={showCost}
        onSaved={() => { list.refresh(); reloadCats(); }}
      />

      <ProductDetailDialog
        productId={detailId}
        onClose={() => setDetailId(null)}
        onEdit={(p) => { setDetailId(null); openEdit(p); }}
        onAddVariant={(p) => { setDetailId(null); setVariantFor(p); }}
        onChanged={() => { list.refresh(); reloadCats(); }}
      />

      <VariantDialog
        product={variantFor}
        onClose={() => setVariantFor(null)}
        onSaved={() => { list.refresh(); }}
      />

      <LabelDialog product={labelTarget} onOpenChange={(o) => { if (!o) setLabelTarget(null); }} />
    </div>
  );
}

// ============================== product form ==============================

type ProductForm = {
  name: string; sku: string; barcode: string; brand: string; manufacturer: string; unit: string;
  categoryId: string; description: string;
  costPrice: number | null; retailPrice: number | null; wholesalePrice: number | null;
  taxCategoryId: string; trackBatches: boolean; reorderLevel: string;
  isbn10: string; isbn13: string; author: string; publisher: string; edition: string;
  publicationYear: string; language: string;
  sizeLabel: string; ageRange: string; storageInstructions: string; stageTag: string;
  imageUrl: string;
};

const emptyForm = (taxCats: TaxCategory[]): ProductForm => ({
  name: '', sku: '', barcode: '', brand: '', manufacturer: '', unit: 'pcs',
  categoryId: 'none', description: '',
  costPrice: 0, retailPrice: 0, wholesalePrice: null,
  taxCategoryId: taxCats.find((t) => t.isDefault)?.id ?? 'none',
  trackBatches: false, reorderLevel: '',
  isbn10: '', isbn13: '', author: '', publisher: '', edition: '', publicationYear: '', language: '',
  sizeLabel: '', ageRange: '', storageInstructions: '', stageTag: 'none',
  imageUrl: '',
});

const detailToForm = (d: ProductDetail, taxCats: TaxCategory[]): ProductForm => ({
  name: d.name, sku: d.sku, barcode: d.barcode ?? '', brand: d.brand ?? '', manufacturer: d.manufacturer ?? '',
  unit: d.unit, categoryId: d.categoryId ?? 'none', description: d.description ?? '',
  costPrice: d.costPrice ?? null, retailPrice: d.retailPrice, wholesalePrice: d.wholesalePrice,
  taxCategoryId: d.taxCategoryId ?? 'none', trackBatches: d.trackBatches, reorderLevel: String(d.reorderLevel),
  isbn10: d.isbn10 ?? '', isbn13: d.isbn13 ?? '', author: d.author ?? '', publisher: d.publisher ?? '',
  edition: d.edition ?? '', publicationYear: d.publicationYear ?? '', language: d.language ?? '',
  sizeLabel: d.sizeLabel ?? '', ageRange: d.ageRange ?? '', storageInstructions: d.storageInstructions ?? '',
  stageTag: d.stageTag ?? 'none',
  imageUrl: d.imageUrl ?? '',
});

function ProductFormDialog({ open, onOpenChange, editId, cats, taxCats, showCost, onSaved }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editId: string | null;
  cats: Category[];
  taxCats: TaxCategory[];
  showCost: boolean;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState<ProductForm>(emptyForm(taxCats));
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [babyOpen, setBabyOpen] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Uploads a product image through the org's active image storage provider
  // (Settings → Image Storage) and stores the returned URL on the form.
  const uploadImage = async (file: File) => {
    if (uploadingImage) return;
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: 'Image too large', description: 'Images must be at most 5 MB. Compress it and try again.', variant: 'destructive' });
      return;
    }
    setUploadingImage(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('purpose', 'product');
      const d = await apiUpload<{ id: string; url: string; provider: string }>('/api/images/upload', fd);
      set('imageUrl', d.url);
      toast({
        title: 'Image uploaded',
        description: `Stored via ${d.provider === 'DATABASE' ? 'the database (built-in)' : d.provider === 'VERCEL_BLOB' ? 'Vercel Blob' : 'Cloudinary'}. Save the product to apply it.`,
      });
    } catch (e) {
      toast({ title: 'Upload failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  useEffect(() => {
    if (!open) return;
    if (editId) {
      setLoading(true);
      apiGet<ProductDetail>(`/api/products/${editId}`)
        .then((d) => {
          setForm(detailToForm(d, taxCats));
          setBookOpen(!!(d.isbn10 || d.isbn13 || d.author || d.publisher || d.edition || d.publicationYear || d.language));
          setBabyOpen(!!(d.sizeLabel || d.ageRange || d.storageInstructions || d.stageTag));
        })
        .catch((e) => {
          toast({ title: 'Could not load product', description: errorMessage(e), variant: 'destructive' });
          onOpenChange(false);
        })
        .finally(() => setLoading(false));
    } else {
      setForm(emptyForm(taxCats));
      setBookOpen(false);
      setBabyOpen(false);
    }
  }, [open, editId]);

  const set = <K extends keyof ProductForm>(key: K, value: ProductForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = async () => {
    if (!form.name.trim() || !form.sku.trim()) {
      toast({ title: 'Missing details', description: 'Product name and SKU are required.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        sku: form.sku.trim(),
        barcode: clean(form.barcode),
        description: clean(form.description),
        brand: clean(form.brand),
        manufacturer: clean(form.manufacturer),
        unit: clean(form.unit) ?? 'pcs',
        categoryId: form.categoryId === 'none' ? null : form.categoryId,
        retailPrice: form.retailPrice ?? 0,
        wholesalePrice: form.wholesalePrice,
        taxCategoryId: form.taxCategoryId === 'none' ? null : form.taxCategoryId,
        trackBatches: form.trackBatches,
        reorderLevel: intOr0(form.reorderLevel),
        isbn10: clean(form.isbn10),
        isbn13: clean(form.isbn13),
        author: clean(form.author),
        publisher: clean(form.publisher),
        edition: clean(form.edition),
        publicationYear: clean(form.publicationYear),
        language: clean(form.language),
        sizeLabel: clean(form.sizeLabel),
        ageRange: clean(form.ageRange),
        storageInstructions: clean(form.storageInstructions),
        stageTag: form.stageTag === 'none' ? null : form.stageTag,
        imageUrl: clean(form.imageUrl),
      };
      // Cost price is only editable/visible with inventory permission; never overwrite
      // it with a blind value.
      if (form.costPrice !== null) payload.costPrice = form.costPrice;

      if (editId) {
        await apiPatch(`/api/products/${editId}`, payload);
        toast({ title: 'Product updated', description: `${payload.name} saved.` });
      } else {
        await apiPost('/api/products', payload);
        toast({ title: 'Product created', description: `${payload.name} (${payload.sku}) added to the catalog.` });
      }
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast({ title: 'Could not save product', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={editId ? 'Edit Product' : 'Add Product'}
      description={editId ? 'Update catalog details. Changes are audited.' : 'Add a new product to the organization catalog.'}
      footer={
        <div className="flex justify-end gap-2 w-full">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy || loading} className="bg-emerald-600 hover:bg-emerald-700 text-white">
            {busy ? 'Saving…' : editId ? 'Save changes' : 'Create product'}
          </Button>
        </div>
      }
    >
      {loading ? (
        <Loading rows={6} />
      ) : (
        <div className="space-y-5">
          {/* -------- Basics -------- */}
          <section className="space-y-3">
            <SectionTitle>Basics</SectionTitle>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Product name" required>
                <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Perfume Rice 5kg" maxLength={200} />
              </Field>
              <Field label="SKU" required hint="Unique stock keeping unit">
                <Input value={form.sku} onChange={(e) => set('sku', e.target.value)} placeholder="e.g. PROV-RICE-5" maxLength={60} />
              </Field>
              <Field label="Barcode" hint="EAN/UPC — scans at the POS">
                <Input value={form.barcode} onChange={(e) => set('barcode', e.target.value)} placeholder="Optional" maxLength={60} />
              </Field>
              <Field label="Brand">
                <Input value={form.brand} onChange={(e) => set('brand', e.target.value)} placeholder="Optional" maxLength={120} />
              </Field>
              <Field label="Manufacturer">
                <Input value={form.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} placeholder="Optional" maxLength={120} />
              </Field>
              <Field label="Unit" hint="Selling unit, e.g. pcs, pack, tin">
                <Input value={form.unit} onChange={(e) => set('unit', e.target.value)} maxLength={30} />
              </Field>
              <Field label="Category">
                <Select value={form.categoryId} onValueChange={(v) => set('categoryId', v)}>
                  <SelectTrigger className="bg-background w-full" aria-label="Product category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No category</SelectItem>
                    {cats.map((c) => (
                      <SelectItem key={c.id} value={c.id} disabled={!c.isActive}>
                        {c.parentId ? `${c.parentName} › ${c.name}` : c.name}{!c.isActive ? ' (inactive)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="Description">
              <Textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Optional details" maxLength={2000} />
            </Field>
            {/* -------- Product image (storage provider upload) -------- */}
            <Field label="Product image" hint="Shown on the POS catalog tile. Upload (stored via your configured image provider) or paste an image URL.">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <div className="h-20 w-20 shrink-0 rounded-lg border bg-muted/40 overflow-hidden flex items-center justify-center">
                  {form.imageUrl ? (
                    <img src={form.imageUrl} alt="Product preview" className="h-full w-full object-contain" />
                  ) : (
                    <ImagePlus className="h-6 w-6 text-muted-foreground" aria-hidden />
                  )}
                </div>
                <div className="flex-1 w-full space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="sr-only"
                      aria-label="Upload product image"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadImage(f);
                      }}
                    />
                    <Button type="button" variant="outline" size="sm" onClick={() => imageInputRef.current?.click()} disabled={uploadingImage || busy}>
                      <Upload className="h-3.5 w-3.5 mr-1" />{uploadingImage ? 'Uploading…' : 'Upload image'}
                    </Button>
                    {form.imageUrl && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => set('imageUrl', '')} disabled={busy}>
                        <X className="h-3.5 w-3.5 mr-1" />Remove
                      </Button>
                    )}
                  </div>
                  <Input
                    value={form.imageUrl.startsWith('/api/images/') ? '' : form.imageUrl}
                    onChange={(e) => set('imageUrl', e.target.value)}
                    placeholder="or paste an https:// image URL"
                    className="bg-background"
                    disabled={busy}
                    maxLength={2048}
                  />
                  {form.imageUrl.startsWith('/api/images/') && (
                    <p className="text-[11px] text-muted-foreground">Stored upload ({form.imageUrl}) — remove to clear.</p>
                  )}
                </div>
              </div>
            </Field>
          </section>

          {/* -------- Pricing -------- */}
          <section className="space-y-3">
            <SectionTitle>Pricing</SectionTitle>
            <div className={`grid grid-cols-1 gap-3 ${showCost ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              {showCost && (
                <Field label="Cost price" hint="Current weighted-average cost">
                  <NullableMoneyInput value={form.costPrice} onChange={(v) => set('costPrice', v)} />
                </Field>
              )}
              <Field label="Retail price" required>
                <NullableMoneyInput value={form.retailPrice} onChange={(v) => set('retailPrice', v)} />
              </Field>
              <Field label="Wholesale price" hint="Optional default wholesale tier price">
                <NullableMoneyInput value={form.wholesalePrice} onChange={(v) => set('wholesalePrice', v)} />
              </Field>
            </div>
          </section>

          {/* -------- Tax & tracking -------- */}
          <section className="space-y-3">
            <SectionTitle>Tax &amp; Tracking</SectionTitle>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Tax category">
                <Select value={form.taxCategoryId} onValueChange={(v) => set('taxCategoryId', v)}>
                  <SelectTrigger className="bg-background w-full" aria-label="Tax category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No tax category</SelectItem>
                    {taxCats.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name} ({t.ratePercent}%){t.isDefault ? ' — default' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Reorder level" hint="Low-stock alert threshold">
                <Input
                  inputMode="numeric" value={form.reorderLevel} placeholder="0"
                  onChange={(e) => set('reorderLevel', e.target.value.replace(/[^0-9]/g, ''))} maxLength={8}
                />
              </Field>
              <Field label="Batch tracking" hint="Track batches & expiry (FEFO)">
                <div className="flex items-center gap-2 h-9">
                  <Switch id="track-batches" checked={form.trackBatches} onCheckedChange={(v) => set('trackBatches', v)} aria-label="Track batches and expiry" />
                  <Label htmlFor="track-batches" className="text-sm text-muted-foreground font-normal cursor-pointer">
                    {form.trackBatches ? 'Enabled' : 'Disabled'}
                  </Label>
                </div>
              </Field>
            </div>
          </section>

          {/* -------- Book details (collapsible) -------- */}
          <Collapsible open={bookOpen} onOpenChange={setBookOpen}>
            <div className="rounded-lg border px-3 py-2.5">
              <CollapsibleTrigger asChild>
                <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={bookOpen}>
                  <BookOpen className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                  <SectionTitle>Book Details</SectionTitle>
                  <span className="text-xs text-muted-foreground">optional — bookshop items</span>
                  <ChevronDown className={`h-4 w-4 ml-auto text-muted-foreground transition-transform ${bookOpen ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="ISBN-10" hint="Exactly 10 characters">
                    <Input value={form.isbn10} onChange={(e) => set('isbn10', e.target.value)} placeholder="e.g. 019400131X" maxLength={10} />
                  </Field>
                  <Field label="ISBN-13" hint="Exactly 13 digits">
                    <Input value={form.isbn13} onChange={(e) => set('isbn13', e.target.value)} placeholder="e.g. 9789964951256" maxLength={13} />
                  </Field>
                  <Field label="Author">
                    <Input value={form.author} onChange={(e) => set('author', e.target.value)} maxLength={160} />
                  </Field>
                  <Field label="Publisher">
                    <Input value={form.publisher} onChange={(e) => set('publisher', e.target.value)} maxLength={160} />
                  </Field>
                  <Field label="Edition">
                    <Input value={form.edition} onChange={(e) => set('edition', e.target.value)} placeholder="e.g. 2nd" maxLength={60} />
                  </Field>
                  <Field label="Publication year">
                    <Input value={form.publicationYear} onChange={(e) => set('publicationYear', e.target.value)} placeholder="e.g. 2021" maxLength={10} />
                  </Field>
                  <Field label="Language">
                    <Input value={form.language} onChange={(e) => set('language', e.target.value)} placeholder="e.g. English" maxLength={60} />
                  </Field>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>

          {/* -------- Mother & baby details (collapsible) -------- */}
          <Collapsible open={babyOpen} onOpenChange={setBabyOpen}>
            <div className="rounded-lg border px-3 py-2.5">
              <CollapsibleTrigger asChild>
                <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={babyOpen}>
                  <Baby className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                  <SectionTitle>Mother &amp; Baby Details</SectionTitle>
                  <span className="text-xs text-muted-foreground">optional</span>
                  <ChevronDown className={`h-4 w-4 ml-auto text-muted-foreground transition-transform ${babyOpen ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Size label" hint="e.g. Size 3 (7–12 kg)">
                    <Input value={form.sizeLabel} onChange={(e) => set('sizeLabel', e.target.value)} maxLength={60} />
                  </Field>
                  <Field label="Age range" hint="e.g. 0–12 months">
                    <Input value={form.ageRange} onChange={(e) => set('ageRange', e.target.value)} maxLength={60} />
                  </Field>
                  <Field label="Storage instructions">
                    <Input value={form.storageInstructions} onChange={(e) => set('storageInstructions', e.target.value)} maxLength={500} />
                  </Field>
                  <Field label="Journey stage tag" hint="Informational, non-medical">
                    <Select value={form.stageTag} onValueChange={(v) => set('stageTag', v)}>
                      <SelectTrigger className="bg-background w-full" aria-label="Journey stage tag"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {STAGE_TAGS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        </div>
      )}
    </FormDialog>
  );
}

// ============================== product detail ==============================

function ProductDetailDialog({ productId, onClose, onEdit, onAddVariant, onChanged }: {
  productId: string | null;
  onClose: () => void;
  onEdit: (p: ProductDetail) => void;
  onAddVariant: (p: ProductRow) => void;
  onChanged: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const canUpdate = can(user, 'products.update');
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const load = useCallback(async () => {
    if (!productId) return;
    setLoading(true);
    try {
      setDetail(await apiGet<ProductDetail>(`/api/products/${productId}`));
    } catch (e) {
      toast({ title: 'Could not load product', description: errorMessage(e), variant: 'destructive' });
      onClose();
    } finally {
      setLoading(false);
    }
  }, [productId]);

  useEffect(() => {
    if (productId) load();
    else setDetail(null);
  }, [productId, load]);

  const reactivate = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await apiPatch(`/api/products/${detail.id}`, { isActive: true });
      toast({ title: 'Product reactivated', description: `${detail.name} is active again.` });
      onChanged();
      await load();
    } catch (e) {
      toast({ title: 'Could not reactivate', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const open = !!productId;
  const bookFields = detail
    ? [
        ['ISBN-10', detail.isbn10], ['ISBN-13', detail.isbn13], ['Author', detail.author],
        ['Publisher', detail.publisher], ['Edition', detail.edition],
        ['Publication year', detail.publicationYear], ['Language', detail.language],
      ].filter(([, v]) => v) as [string, string][]
    : [];
  const babyFields = detail
    ? [
        ['Size', detail.sizeLabel], ['Age range', detail.ageRange],
        ['Storage', detail.storageInstructions],
        ['Stage', detail.stageTag ? STAGE_TAGS.find((s) => s.value === detail.stageTag)?.label : null],
      ].filter(([, v]) => v) as [string, string][]
    : [];

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(o) => { if (!o && !busy) onClose(); }}
        size="full"
        icon={<Package className="h-5 w-5" />}
        title={detail?.name ?? 'Product'}
        description={detail ? `${detail.sku} · ${categoryPath(detail)}` : undefined}
        footer={
          detail && canUpdate ? (
            <div className="flex flex-wrap justify-end gap-2 w-full">
              <Button variant="outline" onClick={() => onAddVariant(detail)} disabled={busy}>
                <GitBranch className="h-4 w-4" aria-hidden /> Add Variant
              </Button>
              {detail.isActive ? (
                <Button variant="outline" className="text-rose-600 hover:text-rose-700" onClick={() => setConfirmDeactivate(true)} disabled={busy}>
                  <PowerOff className="h-4 w-4" aria-hidden /> Deactivate
                </Button>
              ) : (
                <Button variant="outline" className="text-emerald-700 hover:text-emerald-800" onClick={reactivate} disabled={busy}>
                  <Power className="h-4 w-4" aria-hidden /> Reactivate
                </Button>
              )}
              <Button onClick={() => onEdit(detail)} disabled={busy} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                <Pencil className="h-4 w-4" aria-hidden /> Edit
              </Button>
            </div>
          ) : undefined
        }
      >
        {loading || !detail ? (
          <Loading rows={6} />
        ) : (
          <div className="space-y-5">
            {detail.isLowStock && detail.trackStock && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
                <span>
                  Low stock: <strong>{formatQty(detail.stockTotal)}</strong> on hand
                  {detail.reorderLevel > 0 && <> (reorder level {formatQty(detail.reorderLevel)})</>}.
                  {detail.reservedTotal > 0 && <> {formatQty(detail.reservedTotal)} reserved for wholesale orders.</>}
                </span>
              </div>
            )}

            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <InfoRow label="Retail price" value={<Money minor={detail.retailPrice} />} />
              <InfoRow label="Wholesale price" value={detail.wholesalePrice == null ? '—' : <Money minor={detail.wholesalePrice} />} />
              {detail.costPrice != null && <InfoRow label="Cost price" value={<Money minor={detail.costPrice} />} />}
              <InfoRow label="Tax" value={detail.taxCategoryName ? `${detail.taxCategoryName} (${(detail.taxRateBp ?? 0) / 100}%)` : '—'} />
              <InfoRow label="Brand" value={detail.brand ?? '—'} />
              <InfoRow label="Manufacturer" value={detail.manufacturer ?? '—'} />
              <InfoRow label="Unit" value={detail.unit} />
              <InfoRow label="Barcode" value={detail.barcode ?? '—'} />
              <InfoRow label="Stock on hand" value={detail.trackStock ? `${formatQty(detail.stockTotal)} (${formatQty(detail.availableTotal)} available)` : 'not tracked'} />
              <InfoRow label="Reorder level" value={formatQty(detail.reorderLevel)} />
              <InfoRow label="Batch tracking" value={detail.trackBatches ? 'Enabled (FEFO)' : 'Disabled'} />
              <InfoRow label="Status" value={detail.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="slate">inactive</Badge2>} />
            </section>

            {detail.description && (
              <p className="text-sm text-muted-foreground border-t pt-3">{detail.description}</p>
            )}

            {bookFields.length > 0 && (
              <section className="rounded-lg border p-3">
                <div className="flex items-center gap-2 mb-2"><BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden /><SectionTitle>Book Details</SectionTitle></div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {bookFields.map(([label, value]) => <InfoRow key={label} label={label} value={value} />)}
                </div>
              </section>
            )}

            {babyFields.length > 0 && (
              <section className="rounded-lg border p-3">
                <div className="flex items-center gap-2 mb-2"><Baby className="h-4 w-4 text-muted-foreground" aria-hidden /><SectionTitle>Mother &amp; Baby Details</SectionTitle></div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {babyFields.map(([label, value]) => <InfoRow key={label} label={label} value={value} />)}
                </div>
              </section>
            )}

            {/* Variants */}
            <section className="border-t pt-3">
              <div className="flex items-center gap-2 mb-2">
                <GitBranch className="h-4 w-4 text-muted-foreground" aria-hidden />
                <SectionTitle>Variants ({detail.variants.length})</SectionTitle>
              </div>
              {detail.variants.length === 0 ? (
                <p className="text-sm text-muted-foreground">No variants. Variants share the product record with their own SKU, barcode and optional price override.</p>
              ) : (
                <ul className="divide-y rounded-lg border max-h-56 overflow-y-auto">
                  {detail.variants.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <span className="font-mono text-xs">{v.sku}</span>
                      {v.barcode && <span className="font-mono text-xs text-muted-foreground">{v.barcode}</span>}
                      {Object.entries(v.attributes).map(([k, val]) => (
                        <Badge2 key={k} tone="slate">{k}: {String(val)}</Badge2>
                      ))}
                      {v.priceOverride != null && <Badge2 tone="green">price <Money minor={v.priceOverride} /></Badge2>}
                      {v.costOverride != null && <Badge2 tone="amber">cost <Money minor={v.costOverride} /></Badge2>}
                      {!v.isActive && <Badge2 tone="slate">inactive</Badge2>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Stock by location */}
            <section className="border-t pt-3">
              <div className="flex items-center gap-2 mb-2">
                <Boxes className="h-4 w-4 text-muted-foreground" aria-hidden />
                <SectionTitle>Stock by Location</SectionTitle>
              </div>
              {detail.balances.length === 0 ? (
                <p className="text-sm text-muted-foreground">No stock records yet — balances appear once opening stock, purchases or receipts are recorded.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-64">
                  <table className="w-full text-sm">
                    <thead className="thead-brand sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Location</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Site</th>
                        <th className="text-right font-medium px-3 py-2">On hand</th>
                        <th className="text-right font-medium px-3 py-2">Reserved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.balances.map((b) => (
                        <tr key={b.id} className="border-t">
                          <td className="px-3 py-2">{b.location}</td>
                          <td className="px-3 py-2 text-muted-foreground hidden sm:table-cell">{b.branch ?? b.warehouse ?? '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">{formatQty(b.quantity)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{formatQty(b.reserved)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Recent movements */}
            <section className="border-t pt-3">
              <div className="flex items-center gap-2 mb-2">
                <History className="h-4 w-4 text-muted-foreground" aria-hidden />
                <SectionTitle>Recent Movements (last {detail.movements.length})</SectionTitle>
              </div>
              {detail.movements.length === 0 ? (
                <p className="text-sm text-muted-foreground">No stock movements recorded yet.</p>
              ) : (
                <div className="border rounded-lg overflow-auto max-h-72">
                  <table className="w-full text-sm">
                    <thead className="thead-brand sticky top-0">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">When</th>
                        <th className="text-left font-medium px-3 py-2">Type</th>
                        <th className="text-right font-medium px-3 py-2">Qty</th>
                        <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">Location</th>
                        <th className="text-left font-medium px-3 py-2 hidden md:table-cell">By</th>
                        <th className="text-left font-medium px-3 py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.movements.map((m) => (
                        <tr key={m.id} className="border-t">
                          <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{formatDate(m.createdAt)}</td>
                          <td className="px-3 py-2"><Badge2 tone={MOVEMENT_TONE[m.type] ?? 'slate'}>{m.type.replaceAll('_', ' ').toLowerCase()}</Badge2></td>
                          <td className={`px-3 py-2 text-right tabular-nums font-medium ${m.quantity < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                            {m.quantity > 0 ? '+' : ''}{formatQty(m.quantity)}
                          </td>
                          <td className="px-3 py-2 hidden sm:table-cell">{m.location}</td>
                          <td className="px-3 py-2 hidden md:table-cell">{m.user}</td>
                          <td className="px-3 py-2 text-muted-foreground">{m.reason ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </FormDialog>

      <ConfirmDialog
        open={confirmDeactivate}
        onOpenChange={setConfirmDeactivate}
        title={`Deactivate "${detail?.name ?? ''}"?`}
        description="Inactive products can no longer be sold at the POS. This is only allowed when no stock remains on hand — transfer or write off stock first. The product keeps its history and can be reactivated later."
        confirmLabel="Deactivate"
        destructive
        onConfirm={async () => {
          if (!detail) return;
          try {
            await apiPatch(`/api/products/${detail.id}`, { isActive: false });
            toast({ title: 'Product deactivated', description: `${detail.name} is now inactive.` });
            onChanged();
            await load();
          } catch (e) {
            toast({ title: 'Cannot deactivate product', description: errorMessage(e), variant: 'destructive' });
          }
        }}
      />
    </>
  );
}

// ============================== variant dialog ==============================

type AttrRow = { key: string; value: string };

function VariantDialog({ product, onClose, onSaved }: {
  product: ProductRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const showCost = can(user, 'inventory.view');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [attrs, setAttrs] = useState<AttrRow[]>([{ key: '', value: '' }]);
  const [price, setPrice] = useState<number | null>(null);
  const [cost, setCost] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const open = !!product;
  useEffect(() => {
    if (open) {
      setSku(''); setBarcode(''); setAttrs([{ key: '', value: '' }]); setPrice(null); setCost(null);
    }
  }, [open]);

  const setAttr = (i: number, field: keyof AttrRow, value: string) =>
    setAttrs((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));

  const submit = async () => {
    if (!product) return;
    if (!sku.trim()) {
      toast({ title: 'Missing details', description: 'Variant SKU is required.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const attributes: Record<string, string> = {};
      for (const r of attrs) {
        const k = r.key.trim();
        if (k) attributes[k] = r.value.trim();
      }
      await apiPost(`/api/products/${product.id}/variants`, {
        sku: sku.trim(),
        barcode: clean(barcode),
        attributes,
        priceOverride: price,
        costOverride: showCost ? cost : null,
      });
      toast({ title: 'Variant added', description: `${sku.trim()} added to ${product.name}.` });
      onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Could not add variant', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => { if (!o && !busy) onClose(); }}
      title="Add Variant"
      description={product ? `${product.name} (${product.sku})` : undefined}
      footer={
        <div className="flex justify-end gap-2 w-full">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy} className="bg-emerald-600 hover:bg-emerald-700 text-white">
            {busy ? 'Adding…' : 'Add variant'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Variant SKU" required hint="Unique within this product">
            <Input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="e.g. PROV-RICE-5-PACK" maxLength={60} />
          </Field>
          <Field label="Barcode">
            <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Optional" maxLength={60} />
          </Field>
          <Field label="Retail price override" hint="Leave empty to use the product price">
            <NullableMoneyInput value={price} onChange={setPrice} />
          </Field>
          {showCost && (
            <Field label="Cost override" hint="Leave empty to use the product cost">
              <NullableMoneyInput value={cost} onChange={setCost} />
            </Field>
          )}
        </div>

        <Field label="Attributes" hint="e.g. size, color, pack — used to tell variants apart">
          <div className="space-y-2">
            {attrs.map((r, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  className="flex-1" placeholder="Name (e.g. size)" value={r.key} maxLength={40}
                  onChange={(e) => setAttr(i, 'key', e.target.value)} aria-label={`Attribute ${i + 1} name`}
                />
                <Input
                  className="flex-1" placeholder="Value (e.g. 5kg)" value={r.value} maxLength={200}
                  onChange={(e) => setAttr(i, 'value', e.target.value)} aria-label={`Attribute ${i + 1} value`}
                />
                <Button
                  variant="ghost" size="icon" aria-label="Remove attribute"
                  onClick={() => setAttrs((rows) => rows.filter((_, idx) => idx !== i))}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button
              variant="outline" size="sm"
              onClick={() => setAttrs((rows) => [...rows, { key: '', value: '' }])}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add attribute
            </Button>
          </div>
        </Field>
      </div>
    </FormDialog>
  );
}

// ============================== categories tab ==============================

function CategoriesTab({ cats, loading, reload }: {
  cats: Category[];
  loading: boolean;
  reload: () => void;
}) {
  const { user } = useApp();
  const { toast } = useToast();
  const canManage = can(user, 'categories.manage');

  const parents = useMemo(() => cats.filter((c) => !c.parentId), [cats]);
  const childrenOf = useMemo(() => {
    const m = new Map<string, Category[]>();
    for (const c of cats) {
      if (c.parentId) {
        const arr = m.get(c.parentId) ?? [];
        arr.push(c);
        m.set(c.parentId, arr);
      }
    }
    return m;
  }, [cats]);

  const [formOpen, setFormOpen] = useState(false);
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [presetParent, setPresetParent] = useState<Category | null>(null);
  const [deactivateCat, setDeactivateCat] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);

  const openCreate = (parent?: Category | null) => { setEditCat(null); setPresetParent(parent ?? null); setFormOpen(true); };
  const openEdit = (c: Category) => { setEditCat(c); setPresetParent(null); setFormOpen(true); };

  const reactivate = async (c: Category) => {
    setBusy(true);
    try {
      await apiPatch(`/api/categories/${c.id}`, { isActive: true });
      toast({ title: 'Category reactivated', description: `"${c.name}" is active again.` });
      reload();
    } catch (e) {
      toast({ title: 'Could not reactivate', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {cats.length} categor{cats.length === 1 ? 'y' : 'ies'} — a two-level tree: parent categories with subcategories.
        </p>
        {canManage && (
          <Button onClick={() => openCreate()} className="bg-emerald-600 hover:bg-emerald-700 text-white w-fit">
            <Plus className="h-4 w-4" aria-hidden /> Add Category
          </Button>
        )}
      </div>

      {loading ? (
        <Loading rows={6} />
      ) : parents.length === 0 ? (
        <EmptyState
          title="No categories yet"
          description="Create your first category to organize the catalog — e.g. Provisions, Books & Stationery or Mother & Babycare."
          action={canManage ? (
            <Button onClick={() => openCreate()} className="bg-emerald-600 hover:bg-emerald-700 text-white"><Plus className="h-4 w-4" aria-hidden /> Add Category</Button>
          ) : undefined}
        />
      ) : (
        parents.map((parent) => {
          const children = childrenOf.get(parent.id) ?? [];
          return (
            <div key={parent.id} className="rounded-lg border bg-card">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 sm:p-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Tag className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden />
                    <p className="font-medium">{parent.name}</p>
                    {parent.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="slate">inactive</Badge2>}
                    <span className="text-xs text-muted-foreground">
                      {parent.productCount} product{parent.productCount === 1 ? '' : 's'} · {children.length} subcategor{children.length === 1 ? 'y' : 'ies'}
                    </span>
                  </div>
                  {parent.description && <p className="text-sm text-muted-foreground mt-1">{parent.description}</p>}
                </div>
                {canManage && (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="icon" aria-label={`Add subcategory to ${parent.name}`} onClick={() => openCreate(parent)} disabled={busy}>
                      <Plus className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`Edit ${parent.name}`} onClick={() => openEdit(parent)} disabled={busy}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {parent.isActive ? (
                      <Button variant="ghost" size="icon" aria-label={`Deactivate ${parent.name}`} className="text-rose-600" onClick={() => setDeactivateCat(parent)} disabled={busy}>
                        <PowerOff className="h-4 w-4" />
                      </Button>
                    ) : (
                      <Button variant="ghost" size="icon" aria-label={`Reactivate ${parent.name}`} className="text-emerald-700" onClick={() => reactivate(parent)} disabled={busy}>
                        <Power className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {children.length > 0 && (
                <div className="border-t px-3 sm:px-4 py-1">
                  <ul className="ml-2 sm:ml-4 border-l-2 border-muted pl-3 sm:pl-4">
                    {children.map((c) => (
                      <li key={c.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 py-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-medium">{c.name}</p>
                            {c.isActive ? <Badge2 tone="green">active</Badge2> : <Badge2 tone="slate">inactive</Badge2>}
                            <span className="text-xs text-muted-foreground">{c.productCount} product{c.productCount === 1 ? '' : 's'}</span>
                          </div>
                          {c.description && <p className="text-xs text-muted-foreground mt-0.5">{c.description}</p>}
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-1 shrink-0">
                            <Button variant="ghost" size="icon" aria-label={`Edit ${c.name}`} onClick={() => openEdit(c)} disabled={busy}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            {c.isActive ? (
                              <Button variant="ghost" size="icon" aria-label={`Deactivate ${c.name}`} className="text-rose-600" onClick={() => setDeactivateCat(c)} disabled={busy}>
                                <PowerOff className="h-4 w-4" />
                              </Button>
                            ) : (
                              <Button variant="ghost" size="icon" aria-label={`Reactivate ${c.name}`} className="text-emerald-700" onClick={() => reactivate(c)} disabled={busy}>
                                <Power className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })
      )}

      <CategoryFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editCat={editCat}
        presetParent={presetParent}
        parents={parents}
        onSaved={reload}
      />

      <ConfirmDialog
        open={!!deactivateCat}
        onOpenChange={(o) => { if (!o) setDeactivateCat(null); }}
        title={`Deactivate "${deactivateCat?.name ?? ''}"?`}
        description="Deactivation is blocked while products are assigned to the category or it has subcategories. Existing product history is preserved."
        confirmLabel="Deactivate"
        destructive
        onConfirm={async () => {
          if (!deactivateCat) return;
          try {
            await apiPatch(`/api/categories/${deactivateCat.id}`, { isActive: false });
            toast({ title: 'Category deactivated', description: `"${deactivateCat.name}" is now inactive.` });
            setDeactivateCat(null);
            reload();
          } catch (e) {
            toast({ title: 'Cannot deactivate category', description: errorMessage(e), variant: 'destructive' });
          }
        }}
      />
    </div>
  );
}

// ============================== category form ==============================

function CategoryFormDialog({ open, onOpenChange, editCat, presetParent, parents, onSaved }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editCat: Category | null;
  presetParent: Category | null;
  parents: Category[];
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('none');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editCat) {
      setName(editCat.name);
      setParentId(editCat.parentId ?? 'none');
      setDescription(editCat.description ?? '');
    } else {
      setName('');
      setParentId(presetParent?.id ?? 'none');
      setDescription('');
    }
  }, [open, editCat, presetParent]);

  const submit = async () => {
    if (!name.trim()) {
      toast({ title: 'Missing details', description: 'Category name is required.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      if (editCat) {
        await apiPatch(`/api/categories/${editCat.id}`, {
          name: name.trim(),
          description: clean(description),
        });
        toast({ title: 'Category updated', description: `"${name.trim()}" saved.` });
      } else {
        await apiPost('/api/categories', {
          name: name.trim(),
          parentId: parentId === 'none' ? null : parentId,
          description: clean(description),
        });
        toast({ title: 'Category created', description: `"${name.trim()}" added to the category tree.` });
      }
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast({ title: 'Could not save category', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editCat ? 'Edit Category' : 'Add Category'}
      description={editCat ? 'Rename or update the description. The parent cannot be changed.' : 'Create a top-level category or a subcategory.'}
      footer={
        <div className="flex justify-end gap-2 w-full">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy} className="bg-emerald-600 hover:bg-emerald-700 text-white">
            {busy ? 'Saving…' : editCat ? 'Save changes' : 'Create category'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rice & Grains" maxLength={100} autoFocus />
        </Field>
        <Field
          label="Parent category"
          hint={editCat
            ? 'Categories cannot be moved once created.'
            : 'Subcategories sit under a top-level category (two levels maximum).'}
        >
          {editCat ? (
            <Input value={editCat.parentName ?? 'Top-level category'} disabled />
          ) : (
            <Select value={parentId} onValueChange={setParentId}>
              <SelectTrigger className="bg-background w-full" aria-label="Parent category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Top-level (no parent)</SelectItem>
                {parents.map((p) => (
                  <SelectItem key={p.id} value={p.id} disabled={!p.isActive}>
                    {p.name}{!p.isActive ? ' (inactive)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Description">
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" maxLength={500} />
        </Field>
      </div>
    </FormDialog>
  );
}

// ============================== label printing ==============================

/**
 * Shelf-label printing for a product (Settings → Devices aware).
 * - Raw thermal (USB / bridge): native ESC/POS labels — barcode + QR printed
 *   by the printer itself, cut between copies.
 * - Browser: an A4 sheet of 24 labels (grid) or a continuous thermal strip,
 *   via the system print dialog — works on every deployment.
 * The live preview renders the exact barcode (CODE128 via JsBarcode) and QR
 * (qrcode) that will be printed.
 */
function LabelDialog({ product, onOpenChange }: { product: ProductRow | null; onOpenChange: (o: boolean) => void }) {
  const { toast } = useToast();
  const [pcfg] = usePrinterConfig();
  const [qty, setQty] = useState('1');
  const [withQr, setWithQr] = useState(true);
  const [withPrice, setWithPrice] = useState(true);
  const [busy, setBusy] = useState(false);
  const bcRef = useRef<SVGSVGElement>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  const code = (product?.barcode || product?.sku || '').trim();
  const copies = Math.max(1, Math.min(200, parseInt(qty, 10) || 1));

  useEffect(() => {
    setQty('1');
    setQrUrl(null);
    if (!product || !code) return;
    let cancelled = false;
    void (async () => {
      try {
        const JsBarcode = (await import('jsbarcode')).default;
        if (bcRef.current) {
          bcRef.current.innerHTML = '';
          JsBarcode(bcRef.current, code, { format: 'CODE128', width: 1.6, height: 46, displayValue: true, fontSize: 13, margin: 2, lineColor: '#000' });
        }
      } catch { /* barcode preview unavailable */ }
      try {
        const QRCode = await import('qrcode');
        const url = await QRCode.toDataURL(code, { margin: 1, width: 200 });
        if (!cancelled) setQrUrl(url);
      } catch { /* QR preview unavailable */ }
    })();
    return () => { cancelled = true; };
  }, [product?.id, code]);

  if (!product) return null;

  /** One label cell as print-ready HTML (barcode SVG + QR cloned from the live preview). */
  const cellHtml = (): string => {
    const bcSvg = bcRef.current?.outerHTML ?? `<div style="font-family:monospace">${escapeHtml(code)}</div>`;
    const qrImg = withQr && qrUrl ? `<img src="${qrUrl}" alt="QR" style="width:17mm;height:17mm" />` : '';
    return `
      <div class="label">
        <div class="name">${escapeHtml(product.name)}</div>
        <div class="mid">
          <div class="bc">${bcSvg}</div>
          ${qrImg}
        </div>
        <div class="foot">
          ${withPrice ? `<span class="price">${escapeHtml(formatMoney(product.retailPrice, CURRENCY_SYMBOL))}</span>` : ''}
          <span class="sku">${escapeHtml(product.sku)}${product.unit && product.unit !== 'pcs' ? ` · ${escapeHtml(product.unit)}` : ''}</span>
        </div>
      </div>`;
  };

  const printA4 = () => {
    browserPrintHtml(`
      <style>
        .sheet { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2mm; }
        .label { border: 0.3mm dotted #999; height: 31.5mm; padding: 1.5mm; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between; font-family: Arial, sans-serif; }
        .name { font-size: 9.5px; font-weight: 700; line-height: 1.15; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        .mid { display: flex; align-items: center; justify-content: center; gap: 2mm; }
        .mid svg { max-width: 44mm; max-height: 13mm; }
        .foot { display: flex; justify-content: space-between; align-items: baseline; font-size: 8.5px; color: #333; }
        .price { font-size: 10.5px; font-weight: 700; color: #000; }
        .sku { font-family: ui-monospace, monospace; }
      </style>
      <div class="sheet">${cellHtml().repeat(copies)}</div>
    `);
  };

  const printStrip = () => {
    browserPrintHtml(`
      <style>
        .labels { width: 100%; }
        .label { text-align: center; padding: 3mm 0; border-bottom: 0.3mm dashed #999; page-break-inside: avoid; font-family: Arial, sans-serif; }
        .label:last-child { border-bottom: none; }
        .name { font-size: 11px; font-weight: 700; }
        .mid { display: flex; align-items: center; justify-content: center; gap: 3mm; margin: 2mm 0; }
        .price { font-size: 13px; font-weight: 700; }
        .sku { font-size: 8.5px; color: #333; font-family: ui-monospace, monospace; }
      </style>
      <div class="labels">${cellHtml().repeat(copies)}</div>
    `, { widthMm: pcfg.paper });
  };

  const printRaw = async () => {
    setBusy(true);
    try {
      const out = await printLabelsRaw(
        { name: product.name, sku: product.sku, barcode: product.barcode, priceMinor: product.retailPrice, unit: product.unit },
        copies,
        { paper: pcfg.paper, currencySymbol: CURRENCY_SYMBOL, withQr, withPrice, autoCut: pcfg.autoCut },
      );
      toast(out.ok
        ? { title: 'Labels sent', description: out.message }
        : { title: 'Label printer', description: out.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={!!product}
      onOpenChange={onOpenChange}
      title={`Print labels — ${product.name}`}
      description={`${product.sku}${product.barcode ? ` · barcode ${product.barcode}` : ' · no barcode set, the SKU will be printed'}. Configure the printer in Settings → Devices.`}
      icon={<Tag className="h-5 w-5" />}
      footer={
        <>
          {pcfg.method !== 'browser' && (
            <Button disabled={busy} onClick={() => { void printRaw(); }} className="bg-emerald-600 hover:bg-emerald-700">
              <Printer className="h-4 w-4 mr-1.5" />{busy ? 'Sending…' : `Send ${copies} to thermal printer`}
            </Button>
          )}
          <Button variant="outline" onClick={printA4}><Printer className="h-4 w-4 mr-1.5" />A4 sheet ({copies})</Button>
          <Button variant="outline" onClick={printStrip}><Printer className="h-4 w-4 mr-1.5" />Browser thermal strip</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border bg-white p-4 flex flex-col items-center gap-2 text-slate-900" data-testid="label-preview">
          <p className="text-sm font-bold text-center leading-tight line-clamp-2">{product.name}</p>
          <div className="flex items-center gap-3">
            <svg ref={bcRef} aria-label={`Barcode for ${code}`} role="img" />
            {withQr && qrUrl && <img src={qrUrl} alt={`QR code for ${code}`} className="h-16 w-16" />}
          </div>
          <div className="flex items-baseline justify-between w-full text-xs text-slate-600">
            {withPrice ? <span className="font-bold text-slate-900">{formatMoney(product.retailPrice, CURRENCY_SYMBOL)}</span> : <span />}
            <span className="font-mono">{product.sku}</span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Copies" hint="1–200">
            <Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className="bg-background" aria-label="Label copies" />
          </Field>
          <label className="flex items-end gap-2 pb-1 text-xs">
            <Switch checked={withPrice} onCheckedChange={setWithPrice} aria-label="Include price on labels" />
            <span className="text-muted-foreground">Include price</span>
          </label>
          <label className="flex items-end gap-2 pb-1 text-xs">
            <Switch checked={withQr} onCheckedChange={setWithQr} aria-label="Include QR code on labels" />
            <span className="text-muted-foreground">Include QR</span>
          </label>
        </div>
        <p className="text-[11px] text-muted-foreground">
          The barcode (CODE128) scans back as {code}. The QR encodes the same value — both are printed natively by thermal printers and render in the browser sheet.
        </p>
      </div>
    </FormDialog>
  );
}
