'use client';
// Repent Enterprise — Online Shop publishing module (e-commerce Stage 2).
// Developed and Powered by KINGTECH PLC.
//
// The Stage 2 admin surface for the public storefront: the shop master
// switch, the product publish table (slug / online copy / online price
// override / SEO fields / featured / sort), the category publish list with
// browse slugs, and the per-product multi-image gallery manager (uploads go
// through the org's active Stage 1 image provider; DATABASE bytes die with
// removal — external provider bytes honestly remain in the bucket).
//
// Permissions (enforced server-side; mirrored here for honest buttons):
//   view   → ecommerce.catalog.view (page entry)
//   manage → ecommerce.catalog.manage (publish toggles, edits, slugs, SEO)
//   images → products.update (cover/gallery changes write Product.imageUrl —
//            the same gate as the products form's image upload)
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiUpload, errorMessage } from '@/lib/api-client';
import { CURRENCY_SYMBOL, formatMoney } from '@/lib/money';
import { useApp, can } from '@/components/app/store';
import {
  Badge2, ConfirmDialog, DataTable, EmptyState, Field, FormDialog, Loading, Money, MoneyInput, PageHeader, SearchInput,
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
  ArrowDown, ArrowUp, ExternalLink, Globe, ImagePlus, Info, Loader2, Pencil, Power, PowerOff, Star, Trash2, Upload,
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

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const validSlug = (s: string) => s.length >= 2 && s.length <= 120 && SLUG_RE.test(s);

// ============================== module ==============================

export default function EcommerceModule() {
  const { user } = useApp();
  const canManage = can(user, 'ecommerce.catalog.manage');
  const canManageImages = can(user, 'products.update');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Online Shop"
        description="Publish products to the public storefront, manage slugs, prices, SEO copy and images."
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href="/shop" target="_blank" rel="noopener">
              <ExternalLink className="h-4 w-4" /> Open storefront
            </a>
          </Button>
        }
      />
      <ShopStatusCard canManage={canManage} />
      <Tabs defaultValue="products">
        <TabsList>
          <TabsTrigger value="products">Products</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
        </TabsList>
        <TabsContent value="products" className="mt-4">
          <ProductsPanel canManage={canManage} canManageImages={canManageImages} />
        </TabsContent>
        <TabsContent value="categories" className="mt-4">
          <CategoriesPanel canManage={canManage} />
        </TabsContent>
      </Tabs>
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
