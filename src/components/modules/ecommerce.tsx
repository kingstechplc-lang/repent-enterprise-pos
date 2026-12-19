'use client';
// Repent Enterprise — Online Shop module (e-commerce Stages 2–4).
// Developed and Powered by KINGTECH PLC.
//
// Stage 2 admin surface: the shop master switch, the product publish table
// (slug / online copy / online price override / SEO fields / featured / sort),
// the category publish list with browse slugs, and the per-product multi-image
// gallery manager (uploads go through the org's active Stage 1 image provider;
// DATABASE bytes die with removal — external provider bytes honestly remain
// in the bucket).
// Stage 3 admin surface: the ORDERS queue — every order placed on the public
// storefront, worked through the state machine (PENDING → CONFIRMED → READY →
// COMPLETED, or CANCELLED with a mandatory reason), with a full timeline of
// events and audited transitions.
// Stage 4 admin surface: reservations + COD on the order detail (held slices
// per location, payment settles on COMPLETED, pickup branch, linked customer
// account) and the nav composition refinement — orders-only staff see the
// Orders queue alone (no catalog tabs, no master-switch card).
// Stage 6 admin surface: the DELIVERY tab — zones & rates CRUD (name, flat
// fee, ETA promise, areas hint, active toggle) plus zone/fee/total on the
// order queue and detail (snapshotted at placement — history never rewrites).
//
// Permissions (enforced server-side; mirrored here for honest buttons):
//   view    → ecommerce.catalog.view (catalog tabs) + ecommerce.orders.view (Orders tab)
//   manage  → ecommerce.catalog.manage (publish toggles, edits, slugs, SEO)
//   orders  → ecommerce.orders.manage (confirm / ready / complete / cancel)
//   images  → products.update (cover/gallery changes write Product.imageUrl —
//             the same gate as the products form's image upload)
// Nav entry (Stage 4): catalog.view OR orders.view (see src/components/app/nav.ts).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost, apiUpload, errorMessage } from '@/lib/api-client';
import { CURRENCY_SYMBOL, formatMoney } from '@/lib/money';
import { useApp, can } from '@/components/app/store';
import {
  Badge2, ConfirmDialog, DataTable, EmptyState, Field, FormDialog, Loading, Money, MoneyInput, PageHeader, PaginationBar, SearchInput,
  formatDate, useList,
  type Column,
} from '@/components/app/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import {
  ArrowDown, ArrowUp, ClipboardList, ExternalLink, Globe, ImagePlus, Info, Loader2, MapPin, Pencil, Phone, Power, PowerOff, Star, Trash2, Truck, Upload, X,
} from 'lucide-react';

// ============================== types ==============================

type ShopSettings = { enabled: boolean; shopHostConfigured: boolean };

type ProductPublishSettings = {
  published: boolean;
  featured: boolean;
  slug: string | null;
  onlinePriceOverride: number | null;
  onlineDescription: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  sortOrder: number;
  suggestedSlug: string;
};

type CatalogProduct = {
  id: string;
  sku: string;
  name: string;
  brand: string | null;
  retailPrice: number;
  imageUrl: string | null;
  categoryName: string | null;
  settings: ProductPublishSettings;
};

type CatalogCategory = {
  id: string;
  name: string;
  parentId: string | null;
  published: boolean;
  sortOrder: number;
  slug: string | null;
  suggestedSlug: string;
};

type GalleryImage = {
  id: string;
  url: string;
  filename: string;
  mime: string;
  size: number;
  sortOrder: number;
  isCover: boolean;
  createdAt: string;
};

type ShopOrderRow = {
  id: string;
  number: string;
  status: 'PENDING' | 'CONFIRMED' | 'READY' | 'COMPLETED' | 'CANCELLED';
  fulfilment: 'PICKUP' | 'DELIVERY';
  customerName: string;
  customerPhone: string;
  itemsTotal: number;
  deliveryFee: number;
  deliveryZoneName: string | null;
  itemCount: number;
  createdAt: string;
  customerId: string | null;
  paymentMethod: string;
  paymentStatus: string;
  branchName: string | null;
};

type ShopOrderEventRow = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  createdAt: string;
  user: { name: string } | null;
};

type ShopOrderDetail = {
  id: string;
  number: string;
  status: ShopOrderRow['status'];
  fulfilment: 'PICKUP' | 'DELIVERY';
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  address: string | null;
  note: string | null;
  itemsTotal: number;
  deliveryFee: number;
  deliveryZoneName: string | null;
  itemCount: number;
  cancelReason: string | null;
  paymentMethod: string;
  paymentStatus: string;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; name: string; email: string } | null;
  branch: { id: string; name: string } | null;
  reservedUnits: number;
  reservations: { id: string; quantity: number; locationName: string | null; branchName: string | null }[];
  payments: { id: string; reference: string; amount: number; status: string; providerStatus: string | null; channel: string | null; momoProvider: string | null; failureReason: string | null; verifySource: string | null; createdAt: string; paidAt: string | null }[];
  items: { id: string; name: string; slug: string | null; unitPrice: number; quantity: number; lineTotal: number }[];
  events: ShopOrderEventRow[];
};

// Stage 6 — delivery zones & rates (admin management list row).
type DeliveryZoneRow = {
  id: string;
  name: string;
  areas: string;
  fee: number;
  etaText: string | null;
  active: boolean;
  sortOrder: number;
};

const ORDER_STATUS_TONE: Record<ShopOrderRow['status'], 'amber' | 'sky' | 'navy' | 'green' | 'rose'> = {
  PENDING: 'amber',
  CONFIRMED: 'sky',
  READY: 'navy',
  COMPLETED: 'green',
  CANCELLED: 'rose',
};

const ORDER_STATUS_LABEL: Record<ShopOrderRow['status'], string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  READY: 'Ready',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const validSlug = (s: string) => s.length >= 2 && s.length <= 120 && SLUG_RE.test(s);

// ============================== module ==============================

export default function EcommerceModule() {
  const { user } = useApp();
  const canViewCatalog = can(user, 'ecommerce.catalog.view');
  const canManage = can(user, 'ecommerce.catalog.manage');
  const canManageImages = can(user, 'products.update');
  const canViewOrders = can(user, 'ecommerce.orders.view');
  const canManageOrders = can(user, 'ecommerce.orders.manage');

  // Stage 4 nav refinement: orders-only staff (no catalog.view) get the Orders
  // queue alone — the tab strip, status card and catalog panels adapt.
  const tabsVisible = canViewOrders || canViewCatalog;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Online Shop"
        description={
          canViewCatalog
            ? 'Publish products to the public storefront, manage slugs, prices, SEO copy and images, work the online order queue, and price delivery zones.'
            : 'Work the online order queue — confirm, prepare and hand over customer orders.'
        }
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href="/shop" target="_blank" rel="noopener">
              <ExternalLink className="h-4 w-4" /> Open storefront
            </a>
          </Button>
        }
      />
      {canViewCatalog ? <ShopStatusCard canManage={canManage} /> : null}
      {!tabsVisible ? (
        <EmptyState
          title="No online shop access"
          description="Ask an administrator to grant you online shop (catalog or orders) permissions in Staff → role editor."
        />
      ) : (
        <Tabs defaultValue={canViewOrders ? 'orders' : 'products'}>
          <TabsList>
            {canViewOrders && <TabsTrigger value="orders"><ClipboardList className="mr-1.5 inline h-4 w-4" />Orders</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="products">Products</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="categories">Categories</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="delivery"><Truck className="mr-1.5 inline h-4 w-4" />Delivery</TabsTrigger>}
          </TabsList>
          {canViewOrders && (
            <TabsContent value="orders" className="mt-4">
              <OrdersPanel canManage={canManageOrders} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="products" className="mt-4">
              <ProductsPanel canManage={canManage} canManageImages={canManageImages} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="categories" className="mt-4">
              <CategoriesPanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="delivery" className="mt-4">
              <DeliveryZonesPanel canManage={canManage} />
            </TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
}

// ============================== shop status ==============================

function ShopStatusCard({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  const load = useCallback(async () => {
    try {
      setSettings(await apiGet<ShopSettings>('/api/ecommerce/catalog/settings'));
    } catch (e) {
      toast({ title: 'Could not load shop settings', description: errorMessage(e), variant: 'destructive' });
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const flip = async (enabled: boolean) => {
    if (!settings) return;
    setBusy(true);
    try {
      const r = await apiPatch<{ enabled: boolean }>('/api/ecommerce/catalog/settings', { enabled });
      setSettings({ ...settings, enabled: r.enabled });
      toast({
        title: r.enabled ? 'Online shop is LIVE' : 'Online shop turned off',
        description: r.enabled
          ? 'Published products are now visible on the public storefront.'
          : 'Customers now see the "coming soon" page.',
      });
    } catch (e) {
      toast({ title: 'Could not update the shop', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (!settings) return <Loading rows={1} />;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className={`rounded-lg p-2 ${settings.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <p className="flex items-center gap-2 font-semibold">
                Storefront status
                {settings.enabled ? <Badge2 tone="green">Live</Badge2> : <Badge2 tone="slate">Coming soon</Badge2>}
              </p>
              <p className="text-xs text-muted-foreground">
                {settings.enabled
                  ? 'The public shop is open — published products are visible to customers.'
                  : 'The public shop shows the "coming soon" page until you switch it on.'}
              </p>
            </div>
          </div>
          {canManage ? (
            <div className="flex items-center gap-2">
              <Switch
                checked={settings.enabled}
                disabled={busy}
                onCheckedChange={(v) => (v ? flip(true) : setConfirmOff(true))}
                aria-label="Shop master switch"
              />
              {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>
          ) : (
            <Badge2 tone="amber">View only — ask an admin for publish rights</Badge2>
          )}
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>
            {settings.shopHostConfigured
              ? 'A shop domain is configured (SHOP_HOST) — search indexing arms itself as soon as the shop is enabled.'
              : 'Search indexing is OFF: no public shop domain (SHOP_HOST) is connected yet. Until a real domain exists, the storefront is reachable at /shop only — crawlers are kept out deliberately (honest noindex).'}
          </p>
        </div>

        <ConfirmDialog
          open={confirmOff}
          onOpenChange={setConfirmOff}
          title="Turn the online shop off?"
          description="Customers will immediately see the coming-soon page instead of your catalogue. Published products keep their settings — nothing is lost."
          confirmLabel="Turn off"
          destructive
          onConfirm={() => { setConfirmOff(false); flip(false); }}
        />
      </CardContent>
    </Card>
  );
}

// ============================== products ==============================

function ProductsPanel({ canManage, canManageImages }: { canManage: boolean; canManageImages: boolean }) {
  const { toast } = useToast();
  const products = useProductsList();
  const [edit, setEdit] = useState<CatalogProduct | null>(null);
  const [imagesFor, setImagesFor] = useState<CatalogProduct | null>(null);

  const quickToggle = async (p: CatalogProduct, patch: Record<string, unknown>) => {
    try {
      await apiPatch(`/api/ecommerce/catalog/products/${p.id}`, patch);
      toast({
        title: patch.published === true ? 'Published' : patch.published === false ? 'Unpublished' : 'Updated',
        description: `${p.name} — ${patch.published === true ? 'now visible on the storefront' : patch.published === false ? 'hidden from the storefront' : 'saved'}.`,
      });
      products.refresh();
    } catch (e) {
      toast({ title: 'Update failed', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<CatalogProduct>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (p) => (
        <div className="flex items-center gap-2.5">
          {p.imageUrl ? (
             
            <img src={p.imageUrl} alt="" className="h-9 w-9 rounded-md border object-cover" loading="lazy" />
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded-md border bg-muted text-xs font-bold text-muted-foreground">
              {p.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate font-medium">{p.name}</p>
            <p className="text-[11px] text-muted-foreground">{p.sku}</p>
          </div>
        </div>
      ),
    },
    { key: 'category', header: 'Category', render: (p) => p.categoryName ?? <span className="text-muted-foreground">—</span> },
    { key: 'retail', header: 'Retail', render: (p) => <Money minor={p.retailPrice} /> },
    {
      key: 'online',
      header: 'Online',
      render: (p) => (
        <div className="flex flex-wrap gap-1">
          {p.settings.published ? <Badge2 tone="green">Published</Badge2> : <Badge2 tone="slate">Hidden</Badge2>}
          {p.settings.featured && <Badge2 tone="gold"><Star className="mr-1 inline h-3 w-3" />Featured</Badge2>}
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Online price',
      render: (p) =>
        p.settings.onlinePriceOverride !== null ? (
          <span className="font-medium text-emerald-700">
            {formatMoney(p.settings.onlinePriceOverride)} <span className="text-[10px] font-normal text-muted-foreground">(custom)</span>
          </span>
        ) : (
          <span className="text-muted-foreground">mirrors retail</span>
        ),
    },
    {
      key: 'slug',
      header: 'Slug',
      render: (p) => (
        <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
          {p.settings.slug ?? <span className="text-muted-foreground">{p.settings.suggestedSlug}…</span>}
        </code>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (p) => (
        <div className="flex justify-end gap-1">
          {canManage && (
            <Button
              size="sm"
              variant={p.settings.published ? 'outline' : 'default'}
              className="h-8"
              title={p.settings.published ? 'Unpublish from the storefront' : 'Publish to the storefront'}
              onClick={() => quickToggle(p, { published: !p.settings.published, ...(p.settings.published ? {} : { slug: p.settings.suggestedSlug }) })}
            >
              {p.settings.published ? <PowerOff className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}
              {p.settings.published ? 'Unpublish' : 'Publish'}
            </Button>
          )}
          {canManage && (
            <Button size="sm" variant="ghost" className="h-8" title="Edit publish settings" onClick={() => setEdit(p)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
          <Button size="sm" variant="ghost" className="h-8" title="Manage online images" onClick={() => setImagesFor(p)}>
            <ImagePlus className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full max-w-xs">
          <SearchInput value={products.q} onChange={products.setQ} placeholder="Search products or SKU…" />
        </div>
        <p className="text-xs text-muted-foreground">
          {products.total} active product{products.total === 1 ? '' : 's'} · publish what you want customers to see
        </p>
      </div>

      <DataTable
        columns={columns}
        rows={products.items}
        loading={products.loading}
        pagination={products.pagination}
        empty={
          products.error ? (
            <EmptyState title="Could not load the catalogue" description={products.error} />
          ) : (
            <EmptyState title="No products found" description="Try a different search term." />
          )
        }
      />

      {edit && <ProductEditDialog product={edit} onOpenChange={(o) => !o && setEdit(null)} onSaved={() => { setEdit(null); products.refresh(); }} />}
      {imagesFor && (
        <ProductImagesDialog
          product={imagesFor}
          canManageImages={canManageImages}
          onOpenChange={(o) => !o && setImagesFor(null)}
          onChanged={() => products.refresh()}
        />
      )}
    </div>
  );
}

/** useList wrapper so the panel stays declarative. */
function useProductsList() {
  const [items, setItems] = useState<CatalogProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (p?: number) => {
      setLoading(true);
      setError(null);
      try {
        const data = await apiGet<{ items: CatalogProduct[]; total: number }>(
          `/api/ecommerce/catalog/products?page=${p ?? page}&pageSize=${pageSize}&q=${encodeURIComponent(q)}`
        );
        setItems(data.items ?? []);
        setTotal(data.total ?? 0);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [page, pageSize, q]
  );

  useEffect(() => { const t = setTimeout(() => load(page), q ? 300 : 0); return () => clearTimeout(t); }, [load, page, q]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return {
    items, total, page, q, loading, error,
    setQ: (v: string) => { setQ(v); setPage(1); },
    refresh: () => load(page),
    pagination: { page, totalPages, onPage: setPage, total, pageSize, from, to },
  };
}

// ============================== product edit dialog ==============================

function ProductEditDialog({
  product,
  onOpenChange,
  onSaved,
}: {
  product: CatalogProduct;
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [published, setPublished] = useState(product.settings.published);
  const [featured, setFeatured] = useState(product.settings.featured);
  const [slug, setSlug] = useState(product.settings.slug ?? product.settings.suggestedSlug);
  const [override, setOverride] = useState<number>(product.settings.onlinePriceOverride ?? 0);
  const [overrideOn, setOverrideOn] = useState(product.settings.onlinePriceOverride !== null);
  const [onlineDescription, setOnlineDescription] = useState(product.settings.onlineDescription ?? '');
  const [seoTitle, setSeoTitle] = useState(product.settings.seoTitle ?? '');
  const [seoDescription, setSeoDescription] = useState(product.settings.seoDescription ?? '');
  const [sortOrder, setSortOrder] = useState(String(product.settings.sortOrder ?? 0));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!validSlug(slug.trim().toLowerCase())) {
      toast({
        title: 'Invalid slug',
        description: 'Use 2–120 lowercase letters, digits and single hyphens (no leading/trailing hyphen).',
        variant: 'destructive',
      });
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/ecommerce/catalog/products/${product.id}`, {
        published,
        featured,
        slug: slug.trim().toLowerCase(),
        onlinePriceOverride: overrideOn ? override : null,
        onlineDescription: onlineDescription.trim() === '' ? null : onlineDescription.trim(),
        seoTitle: seoTitle.trim() === '' ? null : seoTitle.trim(),
        seoDescription: seoDescription.trim() === '' ? null : seoDescription.trim(),
        sortOrder: parseInt(sortOrder, 10) || 0,
      });
      toast({ title: 'Publish settings saved', description: `${product.name} — ${published ? 'published on the storefront' : 'hidden from the storefront'}.` });
      onSaved();
    } catch (e) {
      toast({ title: 'Save failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      icon={<Pencil className="h-5 w-5" />}
      title={`Publish settings — ${product.name}`}
      description="Everything below shapes the public product page only. POS data (cost, stock, suppliers) never appears online."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Published on the shop</p>
              <p className="text-xs text-muted-foreground">Visible to customers when the shop is live.</p>
            </div>
            <Switch checked={published} onCheckedChange={setPublished} />
          </div>
          <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Featured</p>
              <p className="text-xs text-muted-foreground">Shows first in the storefront's featured section.</p>
            </div>
            <Switch checked={featured} onCheckedChange={setFeatured} />
          </div>
        </div>

        <Field label="URL slug" hint={`Customers reach this product at /shop/p/${slug.trim().toLowerCase() || '…'} — unique across the shop.`}>
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="e.g. bic-pen-blue" />
        </Field>

        <div className="rounded-lg border p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Online price override</p>
              <p className="text-xs text-muted-foreground">
                {overrideOn ? 'This price is charged online (display only until checkout arrives).' : `Currently mirrors the POS retail price (${formatMoney(product.retailPrice)}).`}
              </p>
            </div>
            <Switch checked={overrideOn} onCheckedChange={setOverrideOn} />
          </div>
          {overrideOn && (
            <div className="mt-3">
              <MoneyInput value={override} onChange={setOverride} placeholder="0.00" />
            </div>
          )}
        </div>

        <Field label="Online description" hint="Marketing copy for the public product page. Leave empty to reuse the POS product description.">
          <Textarea rows={4} value={onlineDescription} onChange={(e) => setOnlineDescription(e.target.value)} placeholder="What makes this product great…" />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="SEO title" hint="Shown as the search result headline. Empty = product name.">
            <Input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} maxLength={200} placeholder={product.name} />
          </Field>
          <Field label="Sort order" hint="Lower numbers appear first (featured still beats sort order).">
            <Input inputMode="numeric" value={sortOrder} onChange={(e) => setSortOrder(e.target.value.replace(/[^0-9]/g, ''))} placeholder="0" />
          </Field>
        </div>

        <Field label="SEO description" hint="Shown under the headline in search results (aim ~160 characters). Empty = first lines of the description.">
          <Textarea rows={2} value={seoDescription} onChange={(e) => setSeoDescription(e.target.value)} maxLength={400} placeholder="" />
        </Field>
      </div>
    </FormDialog>
  );
}

// ============================== product images dialog ==============================

function ProductImagesDialog({
  product,
  canManageImages,
  onOpenChange,
  onChanged,
}: {
  product: CatalogProduct;
  canManageImages: boolean;
  onOpenChange: (o: boolean) => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [items, setItems] = useState<GalleryImage[]>([]);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiGet<{ coverUrl: string | null; items: GalleryImage[] }>(`/api/ecommerce/catalog/products/${product.id}/images`);
      setItems(d.items ?? []);
      setCoverUrl(d.coverUrl ?? null);
    } catch (e) {
      toast({ title: 'Could not load images', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [product.id, toast]);

  useEffect(() => { load(); }, [load]);

  const upload = async (file: File) => {
    if (uploading) return;
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: 'Image too large', description: 'Images must be at most 5 MB. Compress it and try again.', variant: 'destructive' });
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('purpose', 'product');
      fd.append('productId', product.id);
      const d = await apiUpload<{ provider: string; attached?: { autoCover: boolean } }>('/api/images/upload', fd);
      toast({
        title: 'Image added',
        description: `Stored via ${d.provider === 'DATABASE' ? 'the database (built-in)' : d.provider === 'VERCEL_BLOB' ? 'Vercel Blob' : 'Cloudinary'}${d.attached?.autoCover ? ' — also set as the cover (product had none)' : ''}.`,
      });
      await load();
      onChanged();
    } catch (e) {
      toast({ title: 'Upload failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      toast({ title: 'Update failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const order = items.map((x) => x.id);
    [order[i], order[j]] = [order[j], order[i]];
    void act(async () => {
      await apiPatch(`/api/ecommerce/catalog/products/${product.id}/images`, { order });
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="xl"
      icon={<ImagePlus className="h-5 w-5" />}
      title={`Online images — ${product.name}`}
      description="Gallery for the public product page. The first image is the cover used everywhere (cards, search results, shares)."
      footer={
        <>
          {canManageImages ? (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload(f);
                }}
              />
              <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={uploading || busy}>
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                Add image
              </Button>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">You need product-update rights to change images.</p>
          )}
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </>
      }
    >
      {loading ? (
        <Loading rows={2} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No online images yet"
          description={canManageImages ? 'Add the first image — it automatically becomes the cover on the storefront.' : 'Images are managed by staff with product-update rights.'}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {items.length} image{items.length === 1 ? '' : 's'} · cover:{' '}
            {coverUrl ? <Badge2 tone="green">set</Badge2> : <Badge2 tone="amber">none</Badge2>}
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {items.map((img, i) => (
              <li key={img.id} className="overflow-hidden rounded-xl border">
                { }
                <img src={img.url} alt={img.filename} className="aspect-square w-full bg-muted object-cover" loading="lazy" />
                <div className="flex items-center justify-between gap-1 border-t px-2 py-1.5">
                  <span className="text-[10px] text-muted-foreground">
                    {img.isCover ? <Badge2 tone="green">Cover</Badge2> : `#${i + 1}`}
                  </span>
                  {canManageImages && (
                    <div className="flex gap-0.5">
                      <Button size="icon" variant="ghost" className="h-6 w-6" title="Move up" disabled={busy || i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="h-3 w-3" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-6 w-6" title="Move down" disabled={busy || i === items.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="h-3 w-3" />
                      </Button>
                      {!img.isCover && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6"
                          title="Make this the cover"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              await apiPatch(`/api/ecommerce/catalog/products/${product.id}/images`, { coverAssetId: img.id });
                              toast({ title: 'Cover updated', description: 'Cards and search results now show this image.' });
                            })
                          }
                        >
                          <Star className="h-3 w-3" />
                        </Button>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6 text-rose-600 hover:text-rose-700"
                        title="Remove from the online gallery"
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            const r = await apiDelete<{ externalBytesRetained?: boolean; provider?: string }>(
                              `/api/ecommerce/catalog/products/${product.id}/images?assetId=${encodeURIComponent(img.id)}`
                            );
                            toast({
                              title: 'Image removed',
                              description: r.externalBytesRetained
                                ? 'Removed from the shop. The stored file remains in the external provider bucket (bookkeeping row deleted).'
                                : 'Removed from the shop and its stored bytes were deleted.',
                            });
                          })
                        }
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            JPEG, PNG, WebP or GIF · up to 5 MB · stored through your configured image provider (Settings → Image Storage).
          </p>
        </div>
      )}
    </FormDialog>
  );
}

// ============================== categories ==============================

function CategoriesPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [items, setItems] = useState<CatalogCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<CatalogCategory | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await apiGet<{ items: CatalogCategory[] }>('/api/ecommerce/catalog/categories');
      setItems(d.items ?? []);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggle = async (c: CatalogCategory) => {
    const patch: Record<string, unknown> = { published: !c.published };
    if (!c.published && !c.slug) patch.slug = c.suggestedSlug; // deterministic slug on first publish
    try {
      await apiPatch(`/api/ecommerce/catalog/categories/${c.id}`, patch);
      toast({
        title: patch.published ? 'Category published' : 'Category hidden',
        description: patch.published
          ? `${c.name} now appears in storefront navigation.`
          : `${c.name} is hidden from storefront navigation (products stay governed by their own publish flags).`,
      });
      load();
    } catch (e) {
      toast({ title: 'Update failed', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<CatalogCategory>[] = [
    {
      key: 'name',
      header: 'Category',
      render: (c) => {
        const parent = items.find((x) => x.id === c.parentId);
        return (
          <div className="min-w-0">
            <p className="truncate font-medium">
              {parent ? <span className="text-muted-foreground">{parent.name} › </span> : null}
              {c.name}
            </p>
          </div>
        );
      },
    },
    {
      key: 'published',
      header: 'Navigation',
      render: (c) => (c.published ? <Badge2 tone="green">Visible</Badge2> : <Badge2 tone="slate">Hidden</Badge2>),
    },
    {
      key: 'slug',
      header: 'Browse slug',
      render: (c) => (
        <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
          {c.slug ?? <span className="text-muted-foreground">{c.suggestedSlug}…</span>}
        </code>
      ),
    },
    { key: 'sort', header: 'Sort', render: (c) => c.sortOrder },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (c) => (
        <div className="flex justify-end gap-1">
          {canManage && (
            <Button
              size="sm"
              variant={c.published ? 'outline' : 'default'}
              className="h-8"
              onClick={() => toggle(c)}
            >
              {c.published ? <PowerOff className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}
              {c.published ? 'Hide' : 'Publish'}
            </Button>
          )}
          {canManage && (
            <Button size="sm" variant="ghost" className="h-8" title="Edit slug & order" onClick={() => setEdit(c)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Category publishing controls NAVIGATION only — a hidden category's products can still be published
        individually (they simply have no browse link). Browsing a published category shows its published
        products across its subtree.
      </p>
      <DataTable
        columns={columns}
        rows={items}
        loading={loading}
        disablePagination
        empty={error ? <EmptyState title="Could not load categories" description={error} /> : <EmptyState title="No active categories" description="Categories appear here once created in Products & Categories." />}
      />
      {edit && (
        <CategoryEditDialog
          category={edit}
          onOpenChange={(o) => !o && setEdit(null)}
          onSaved={() => { setEdit(null); load(); }}
        />
      )}
    </div>
  );
}

function CategoryEditDialog({ category, onOpenChange, onSaved }: { category: CatalogCategory; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [published, setPublished] = useState(category.published);
  const [slug, setSlug] = useState(category.slug ?? category.suggestedSlug);
  const [sortOrder, setSortOrder] = useState(String(category.sortOrder ?? 0));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const finalSlug = slug.trim().toLowerCase();
    if (!validSlug(finalSlug)) {
      toast({ title: 'Invalid slug', description: 'Use 2–120 lowercase letters, digits and single hyphens.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/ecommerce/catalog/categories/${category.id}`, {
        published,
        slug: finalSlug,
        sortOrder: parseInt(sortOrder, 10) || 0,
      });
      toast({ title: 'Category saved', description: `${category.name} — browse page at /shop/c/${finalSlug}.` });
      onSaved();
    } catch (e) {
      toast({ title: 'Save failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="md"
      icon={<Pencil className="h-5 w-5" />}
      title={`Online settings — ${category.name}`}
      description="Slug and visibility for the storefront's category browse page."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
          <div>
            <p className="text-sm font-medium">Visible in navigation</p>
            <p className="text-xs text-muted-foreground">Shows as a chip on every storefront page.</p>
          </div>
          <Switch checked={published} onCheckedChange={setPublished} />
        </div>
        <Field label="Browse slug" hint={`Customers browse at /shop/c/${slug.trim().toLowerCase() || '…'} — unique across the shop.`}>
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="e.g. books-and-stationery" />
        </Field>
        <Field label="Sort order" hint="Lower numbers appear first in the navigation.">
          <Input inputMode="numeric" value={sortOrder} onChange={(e) => setSortOrder(e.target.value.replace(/[^0-9]/g, ''))} placeholder="0" />
        </Field>
      </div>
    </FormDialog>
  );
}

// ============================== stage 3: orders queue ==============================

const ORDER_STATUS_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'READY', label: 'Ready' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

function OrdersPanel({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState('');
  const list = useList<ShopOrderRow>('/api/ecommerce/orders', { status: status || undefined }, [status]);
  const [detailId, setDetailId] = useState<string | null>(null);

  const columns: Column<ShopOrderRow>[] = [
    {
      key: 'number',
      header: 'Order',
      render: (o) => (
        <div>
          <p className="font-semibold tabular-nums">{o.number}</p>
          <p className="text-[11px] text-muted-foreground">{formatDate(o.createdAt)}</p>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (o) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{o.customerName}</p>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Phone className="h-3 w-3" aria-hidden /> {o.customerPhone}
          </p>
        </div>
      ),
    },
    {
      key: 'fulfilment',
      header: 'Fulfilment',
      render: (o) =>
        o.fulfilment === 'DELIVERY' ? (
          <div className="flex flex-col items-start gap-1">
            <Badge2 tone="navy"><MapPin className="mr-1 inline h-3 w-3" />Delivery</Badge2>
            {o.deliveryZoneName ? <span className="text-[11px] text-muted-foreground">{o.deliveryZoneName}</span> : null}
          </div>
        ) : (
          <div className="flex flex-col items-start gap-1">
            <Badge2 tone="slate">Pickup</Badge2>
            {o.branchName ? <span className="text-[11px] text-muted-foreground">at {o.branchName}</span> : null}
          </div>
        ),
    },
    { key: 'items', header: 'Items', render: (o) => <span className="tabular-nums">{o.itemCount}</span> },
    {
      key: 'total',
      header: 'Total',
      render: (o) => (
        <span className="inline-flex flex-col items-start">
          <Money minor={o.itemsTotal + (o.deliveryFee ?? 0)} />
          {o.deliveryFee > 0 ? <span className="text-[10px] font-semibold text-muted-foreground">incl. delivery</span> : null}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (o) => (
        <div className="space-y-1">
          <Badge2 tone={ORDER_STATUS_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge2>
          {o.paymentMethod === 'PAYSTACK' ? (
            <span className={`block text-[10px] font-semibold ${o.paymentStatus === 'PAID' ? 'text-emerald-700' : 'text-amber-700'}`}>
              {o.paymentStatus === 'PAID' ? 'Paid online' : 'Awaiting payment'}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (o) => (
        <Button size="sm" variant="outline" onClick={() => setDetailId(o.id)}>
          Open
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter orders by status">
          {ORDER_STATUS_FILTERS.map((f) => (
            <button
              key={f.value || 'all'}
              type="button"
              onClick={() => { setStatus(f.value); list.setPage(1); }}
              aria-pressed={status === f.value}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                status === f.value
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                  : 'border-border bg-background text-muted-foreground hover:border-emerald-300 hover:text-emerald-700'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <SearchInput value={list.q} onChange={list.setQ} placeholder="Search order number, name or phone…" />
      </div>

      {list.error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {list.error}
        </p>
      ) : null}
      <DataTable
        rows={list.items}
        columns={columns}
        loading={list.loading && !list.error}
        empty={
          <EmptyState
            title="No online orders yet"
            description="Orders customers place on the public storefront appear here. Flip the shop on (above), publish products, and the queue fills as customers order."
          />
        }
      />
      <PaginationBar {...list.pagination} label="orders" />

      {detailId && (
        <OrderDetailDialog
          id={detailId}
          canManage={canManage}
          onOpenChange={(open) => { if (!open) setDetailId(null); }}
          onChanged={() => list.refresh()}
        />
      )}
    </div>
  );
}

function OrderDetailDialog({
  id,
  canManage,
  onOpenChange,
  onChanged,
}: {
  id: string;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [order, setOrder] = useState<ShopOrderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      setOrder(await apiGet<ShopOrderDetail>(`/api/ecommerce/orders/${id}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const transition = async (status: ShopOrderRow['status'], note?: string, cancelReasonText?: string) => {
    setBusy(true);
    try {
      const updated = await apiPatch<ShopOrderDetail>(`/api/ecommerce/orders/${id}`, {
        status,
        ...(note ? { note } : {}),
        ...(cancelReasonText ? { cancelReason: cancelReasonText } : {}),
      });
      setOrder(updated);
      setCancelOpen(false);
      setCancelReason('');
      toast({
        title: `Order ${updated.number} — ${ORDER_STATUS_LABEL[updated.status]}`,
        description:
          updated.status === 'CANCELLED'
            ? 'The customer record keeps the cancellation reason.'
            : 'Transition recorded in the order timeline.',
      });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not update the order', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const live = order && order.status !== 'COMPLETED' && order.status !== 'CANCELLED';

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      wide
      title={order ? `Order ${order.number}` : 'Order'}
      description={order ? `Placed ${formatDate(order.createdAt)} from the online shop` : undefined}
    >
      {error ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : !order ? (
        <Loading rows={4} />
      ) : (
        <div className="space-y-5">
          {/* status + payment + actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge2 tone={ORDER_STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge2>
              {order.paymentMethod === 'COD' ? (
                order.paymentStatus === 'PAID' ? (
                  <Badge2 tone="green">COD · Paid</Badge2>
                ) : (
                  <Badge2 tone="amber">COD · Pay on handover</Badge2>
                )
              ) : order.paymentStatus === 'PAID' ? (
                <Badge2 tone="green">Paystack · Paid {order.paidAt ? `· ${formatDate(order.paidAt)}` : ''}</Badge2>
              ) : (
                <Badge2 tone="amber">Paystack · Awaiting online payment</Badge2>
              )}
              {order.reservedUnits > 0 ? (
                <Badge2 tone="sky">Stock reserved: {order.reservedUnits} unit{order.reservedUnits === 1 ? '' : 's'}</Badge2>
              ) : null}
            </div>
            {canManage && live && (
              <div className="flex flex-wrap gap-2">
                {order.status === 'PENDING' && (
                  <Button size="sm" disabled={busy} onClick={() => transition('CONFIRMED', 'Confirmed by phone')}>
                    <ClipboardList className="h-4 w-4" /> Confirm
                  </Button>
                )}
                {order.status === 'CONFIRMED' && (
                  <Button size="sm" disabled={busy} onClick={() => transition('READY', 'Prepared and ready')}>
                    <ClipboardList className="h-4 w-4" /> Mark ready
                  </Button>
                )}
                {order.status === 'READY' && (
                  <Button size="sm" disabled={busy} onClick={() => transition('COMPLETED', order.fulfilment === 'PICKUP' ? 'Collected by customer' : 'Delivered')}>
                    <ClipboardList className="h-4 w-4" /> {order.paymentMethod === 'PAYSTACK' ? 'Complete — handed over (paid online)' : 'Complete — paid & handed over'}
                  </Button>
                )}
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => setCancelOpen((v) => !v)}>
                  <X className="h-4 w-4" /> Cancel…
                </Button>
              </div>
            )}
          </div>

          {cancelOpen && canManage && live && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
              <Field label="Cancellation reason" hint="Recorded on the order — the customer may ask why." required>
                <Textarea
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder="e.g. Customer unreachable, out of stock, duplicate…"
                />
              </Field>
              <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setCancelOpen(false)}>Keep order</Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy || cancelReason.trim().length < 3}
                  onClick={() => transition('CANCELLED', undefined, cancelReason.trim())}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />} Cancel order
                </Button>
              </div>
            </div>
          )}

          {order.status === 'CANCELLED' && order.cancelReason && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              Cancelled: {order.cancelReason}
            </p>
          )}

          {/* customer + fulfilment */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Customer</p>
              <p className="mt-1 text-sm font-semibold">
                {order.customerName}
                {order.customer ? (
                  <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700" title={`Account: ${order.customer.email}`}>
                    Account
                  </span>
                ) : null}
              </p>
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                <Phone className="h-3 w-3" aria-hidden />
                <a href={`tel:${order.customerPhone}`} className="font-medium text-emerald-700 hover:underline">{order.customerPhone}</a>
              </p>
              {order.customerEmail ? <p className="text-xs text-muted-foreground">{order.customerEmail}</p> : null}
              {order.customer && order.customer.email !== order.customerEmail ? (
                <p className="text-[11px] text-muted-foreground">Account email: {order.customer.email}</p>
              ) : null}
              {order.note ? (
                <p className="mt-2 rounded bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">“{order.note}”</p>
              ) : null}
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Fulfilment</p>
              <p className="mt-1 text-sm font-semibold">
                {order.fulfilment === 'DELIVERY' ? 'Delivery' : 'Pickup in shop'}
              </p>
              {order.fulfilment === 'PICKUP' && order.branch ? (
                <p className="mt-1 text-xs text-muted-foreground">Collect at <span className="font-medium text-slate-700">{order.branch.name}</span></p>
              ) : null}
              {order.fulfilment === 'DELIVERY' && order.address ? (
                <p className="mt-1 flex items-start gap-1 text-xs text-muted-foreground">
                  <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {order.address}
                </p>
              ) : null}
              {order.fulfilment === 'DELIVERY' && order.deliveryZoneName ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Area: <span className="font-medium text-slate-700">{order.deliveryZoneName}</span>
                  {order.deliveryFee > 0 ? (
                    <>
                      {' '}— delivery fee <span className="font-medium"><Money minor={order.deliveryFee} /></span>
                    </>
                  ) : (
                    ' — free delivery'
                  )}
                </p>
              ) : null}
              {order.fulfilment === 'PICKUP' && !order.branch ? (
                <p className="mt-1 text-xs text-muted-foreground">Collect at our shop after confirmation.</p>
              ) : null}
            </div>
          </div>

          {/* gateway attempts (Stage 5) */}
          {order.payments.length > 0 ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                Online payment attempts ({order.payments.length})
              </p>
              <ul className="mt-1.5 space-y-1.5 text-xs text-emerald-900/80">
                {order.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px]">{p.reference}</span>
                    <span className="flex items-center gap-2">
                      <Money minor={p.amount} />
                      <Badge2 tone={p.status === 'successful' ? 'green' : p.status === 'pending' || p.status === 'processing' ? 'amber' : 'slate'}>{p.status}</Badge2>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] leading-relaxed text-emerald-900/60">
                Hosted Paystack checkout, server-verified. A live attempt blocks cancellation; delayed webhooks recover from
                Sales → Online Payments → Reconcile pending. Refunds stay gateway-level (Online Payments).
              </p>
            </div>
          ) : null}

          {/* reservations — where the held stock sits (Stage 4) */}
          {order.reservations.length > 0 ? (
            <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-800">
                Reserved stock ({order.reservedUnits} unit{order.reservedUnits === 1 ? '' : 's'} held for this order)
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-sky-900/80">
                {order.reservations.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <span>
                      {r.branchName ? `${r.branchName} — ` : ''}{r.locationName ?? 'location removed'}
                    </span>
                    <span className="font-semibold tabular-nums">×{r.quantity}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] leading-relaxed text-sky-900/60">
                Held on the inventory balances (reserved). Cancelling releases it; completing converts it into a real
                SALE stock movement.
              </p>
            </div>
          ) : null}

          {/* items */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Items ({order.itemCount}) — snapshots priced at placement
            </p>
            <div className="mt-2 overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Product</th>
                    <th className="px-3 py-2 text-right font-semibold">Unit</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((it) => (
                    <tr key={it.id} className="border-t">
                      <td className="px-3 py-2">{it.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums"><Money minor={it.unitPrice} /></td>
                      <td className="px-3 py-2 text-right tabular-nums">{it.quantity}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums"><Money minor={it.lineTotal} /></td>
                    </tr>
                  ))}
                  <tr className="border-t bg-muted/40">
                    <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Items total
                    </td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-emerald-700"><Money minor={order.itemsTotal} /></td>
                  </tr>
                  {order.deliveryFee > 0 ? (
                    <>
                      <tr className="border-t">
                        <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Delivery{order.deliveryZoneName ? ` — ${order.deliveryZoneName}` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums"><Money minor={order.deliveryFee} /></td>
                      </tr>
                      <tr className="border-t bg-muted/40">
                        <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Total
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-emerald-700"><Money minor={order.itemsTotal + order.deliveryFee} /></td>
                      </tr>
                    </>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {order.paymentMethod === 'PAYSTACK'
                ? 'Completing this order converts the reserved stock into a real SALE movement through the same ledger POS sales use — the money already arrived online.'
                : 'Completing this order records COD settlement and moves the reserved stock out through the same ledger POS sales use.'}
              {order.deliveryFee > 0
                ? ` The ${order.deliveryZoneName ? `${order.deliveryZoneName} ` : ''}delivery fee above was snapshotted at placement and is included in the total.`
                : order.fulfilment === 'DELIVERY'
                  ? ' No zone rate was chosen for this delivery — any fee was arranged on the confirmation call.'
                  : ''}
            </p>
          </div>

          {/* timeline */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Timeline</p>
            <ol className="mt-2 space-y-2 border-l-2 pl-4">
              {order.events.map((ev) => (
                <li key={ev.id} className="relative text-xs">
                  <span aria-hidden className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-background bg-emerald-500" />
                  <p className="font-semibold">
                    {ev.fromStatus ? `${ORDER_STATUS_LABEL[ev.fromStatus as ShopOrderRow['status']] ?? ev.fromStatus} → ${ORDER_STATUS_LABEL[ev.toStatus as ShopOrderRow['status']] ?? ev.toStatus}` : ORDER_STATUS_LABEL[ev.toStatus as ShopOrderRow['status']] ?? ev.toStatus}
                    <span className="ml-2 font-normal text-muted-foreground">{formatDate(ev.createdAt)}</span>
                  </p>
                  <p className="text-muted-foreground">
                    {ev.user
                      ? `by ${ev.user.name}`
                      : ev.note?.startsWith('Payment received')
                        ? 'automatically — gateway-verified'
                        : ev.note?.startsWith('Reservation expired')
                          ? 'automatic expiry'
                          : 'placed by the customer'}
                    {ev.note ? ` — ${ev.note}` : ''}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </FormDialog>
  );
}

// ============================== delivery zones (Stage 6) ==============================

function DeliveryZonesPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const list = useList<DeliveryZoneRow>('/api/ecommerce/delivery/zones');
  const [edit, setEdit] = useState<DeliveryZoneRow | 'new' | null>(null);
  const [remove, setRemove] = useState<DeliveryZoneRow | null>(null);

  const doRemove = async () => {
    if (!remove) return;
    try {
      const r = await apiDelete<{ deleted: boolean; name: string }>(`/api/ecommerce/delivery/zones/${remove.id}`);
      toast({ title: 'Delivery zone deleted', description: `${r.name} is gone. Orders that used it keep their snapshotted fee + name.` });
      setRemove(null);
      list.refresh();
    } catch (e) {
      toast({ title: 'Could not delete the zone', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<DeliveryZoneRow>[] = [
    {
      key: 'name',
      header: 'Zone',
      render: (z) => (
        <div className="min-w-0">
          <p className="font-semibold">{z.name}</p>
          {z.areas ? <p className="max-w-xs truncate text-[11px] text-muted-foreground">{z.areas}</p> : null}
        </div>
      ),
    },
    {
      key: 'fee',
      header: 'Delivery fee',
      render: (z) => (z.fee > 0 ? <Money minor={z.fee} /> : <Badge2 tone="green">Free</Badge2>),
    },
    { key: 'eta', header: 'ETA', render: (z) => <span className="text-xs">{z.etaText ?? '—'}</span> },
    {
      key: 'active',
      header: 'Status',
      render: (z) => (z.active ? <Badge2 tone="green">Active at checkout</Badge2> : <Badge2 tone="slate">Hidden</Badge2>),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (z) =>
        canManage ? (
          <>
            <Button size="sm" variant="outline" className="mr-1" onClick={() => setEdit(z)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" className="text-rose-600 hover:border-rose-300 hover:text-rose-700" onClick={() => setRemove(z)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        ) : null,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Delivery zones price deliveries up front: name your areas, set a flat fee and an ETA promise — customers
          choose their zone at checkout and the fee is added to their order (snapshotted at placement, so later edits
          never rewrite a placed order).
        </p>
        {canManage && (
          <Button size="sm" onClick={() => setEdit('new')}>
            <Truck className="h-4 w-4" /> Add delivery zone
          </Button>
        )}
      </div>

      {list.error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {list.error}
        </p>
      ) : null}

      <DataTable
        rows={list.items}
        columns={columns}
        loading={list.loading && !list.error}
        empty={
          <EmptyState
            title="No delivery zones yet"
            description="Checkout keeps the honest default — delivery fees are quoted on the confirmation call. Add your first zone to price deliveries up front."
          />
        }
      />
      <PaginationBar {...list.pagination} label="zones" />

      {edit && (
        <ZoneEditDialog
          zone={edit}
          onOpenChange={(o) => { if (!o) setEdit(null); }}
          onSaved={() => { setEdit(null); list.refresh(); }}
        />
      )}

      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => { if (!o) setRemove(null); }}
        title={`Delete “${remove?.name ?? ''}”?`}
        description="Placed orders keep their snapshotted zone name and fee — only future checkouts lose this zone."
        confirmLabel="Delete zone"
        destructive
        onConfirm={doRemove}
      />
    </div>
  );
}

function ZoneEditDialog({
  zone,
  onOpenChange,
  onSaved,
}: {
  zone: DeliveryZoneRow | 'new';
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const z = zone === 'new' ? null : zone;
  const [name, setName] = useState(z?.name ?? '');
  const [fee, setFee] = useState(z?.fee ?? 0);
  const [etaText, setEtaText] = useState(z?.etaText ?? '');
  const [areas, setAreas] = useState(z?.areas ?? '');
  const [active, setActive] = useState(z?.active ?? true);
  const [sortOrder, setSortOrder] = useState(String(z?.sortOrder ?? 0));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      toast({ title: 'Invalid zone name', description: 'Use 2–80 characters.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: cleanName,
        fee,
        etaText: etaText.trim() === '' ? null : etaText.trim(),
        areas: areas.trim(),
        active,
        sortOrder: parseInt(sortOrder, 10) || 0,
      };
      if (z) {
        await apiPatch(`/api/ecommerce/delivery/zones/${z.id}`, payload);
      } else {
        await apiPost('/api/ecommerce/delivery/zones', payload);
      }
      toast({
        title: z ? 'Delivery zone saved' : 'Delivery zone added',
        description: `${cleanName} — ${fee > 0 ? formatMoney(fee) : 'free delivery'}. ${active ? 'Active at checkout.' : 'Hidden from checkout.'}`,
      });
      onSaved();
    } catch (e) {
      toast({ title: 'Save failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      icon={<Truck className="h-5 w-5" />}
      title={z ? `Delivery zone — ${z.name}` : 'Add a delivery zone'}
      description="A named area with a flat delivery fee, shown as a choice card at checkout. Delivery customers pick their area; the fee is added to their order."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{z ? 'Save zone' : 'Add zone'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Zone name" hint="e.g. Adenta & Environs, Accra Central, Tema — unique across your zones.">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Adenta & Environs" />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Delivery fee (GHS)" hint="Flat fee for this zone — 0.00 means free delivery. Snapshotted onto each order at placement.">
            <MoneyInput value={fee} onChange={setFee} placeholder="0.00" />
          </Field>
          <Field label="ETA promise" hint="Optional, shown on the checkout card — e.g. Same day, Within 24 hours.">
            <Input value={etaText} onChange={(e) => setEtaText(e.target.value)} maxLength={60} placeholder="e.g. Same day" />
          </Field>
        </div>

        <Field label="Areas covered (hint)" hint="Neighbourhoods shown on the checkout card so customers recognise their area — one line, comma-separated.">
          <Textarea rows={2} value={areas} onChange={(e) => setAreas(e.target.value)} maxLength={400} placeholder="e.g. Adenta, Madina, Oyarifa, Frafraha" />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Active at checkout</p>
              <p className="text-xs text-muted-foreground">Hidden zones keep their data but never appear to customers.</p>
            </div>
            <Switch checked={active} onCheckedChange={setActive} />
          </div>
          <Field label="Sort order" hint="Lower numbers appear first on the checkout cards.">
            <Input inputMode="numeric" value={sortOrder} onChange={(e) => setSortOrder(e.target.value.replace(/[^-0-9]/g, ''))} placeholder="0" />
          </Field>
        </div>
      </div>
    </FormDialog>
  );
}
