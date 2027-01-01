'use client';
// Repent Enterprise — Online Shop module (e-commerce Stages 2–4).
// Developed and Powered by KINGSTECH PLC.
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
// Stage 7 admin surface: COUPONS CRUD (codes, PERCENT/FIXED, windows, caps),
//   REVIEWS moderation (the master switch + approve/reject queue), the
//   HOMEPAGE content editor (hero copy, announcement strip, featured title),
//   the RETURNS queue (customer requests on completed orders) and the
//   analytics OVERVIEW — plus coupon/discount lines on every order surface.
//
// Permissions (enforced server-side; mirrored here for honest buttons):
//   view    → ecommerce.catalog.view (catalog tabs) + ecommerce.orders.view (Orders tab)
//   manage  → ecommerce.catalog.manage (publish toggles, edits, slugs, SEO)
//   orders  → ecommerce.orders.manage (confirm / ready / complete / cancel)
//   images  → products.update (cover/gallery changes write Product.imageUrl —
//             the same gate as the products form's image upload)
// Nav entry (Stage 4): catalog.view OR orders.view (see src/components/app/nav.ts).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUpload, errorMessage } from '@/lib/api-client';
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
import { browserPrintHtml, usePrinterConfig } from '@/lib/peripherals/printer';
import { escapeHtml } from '@/lib/peripherals/escape-html';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import {
  ArrowDown, ArrowUp, BarChart3, ClipboardList, ExternalLink, Globe, ImagePlus, Info, Layers, Loader2, MapPin, MessageCircle, MessageSquare, Package, PackageCheck, Pencil, Phone, Plus, Power, PowerOff, Printer, Star, Tag, Trash2, Truck, Undo2, Upload, X, Zap,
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
  discountAmount: number; // Stage 7 coupon snapshot — 0 = none
  couponCode: string | null; // Stage 7 snapshot — the applied code, if any
  promotionDiscount: number; // Task 57 — storewide promo savings snapshot (0 = none)
  itemCount: number;
  createdAt: string;
  customerId: string | null;
  paymentMethod: string;
  paymentStatus: string;
  branchName: string | null;
  parcel: { code: string; status: string } | null; // Task 54 — packaging chip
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
  discountAmount: number; // Stage 7 coupon snapshot
  couponCode: string | null; // Stage 7 snapshot
  promotionDiscount: number; // Task 57 — storewide promo savings snapshot
  promotionsApplied: string | null; // Task 57 — JSON snapshot [{name, line, discount}]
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
  // Task 54 — the parcel on this order + the org block the receipt prints.
  parcel: {
    id: string; code: string; status: string; weightGrams: number | null; notes: string | null;
    printedCount: number; packedAt: string | null; dispatchedAt: string | null; createdAt: string;
  } | null;
  org: { name: string; phone: string | null; address: string | null; currencySymbol: string; receiptFooter: string | null };
};

// Task 54 — parcel queue row (Online Shop → Parcels).
type ParcelRow = {
  id: string;
  code: string;
  status: 'CREATED' | 'PACKED' | 'DISPATCHED' | 'VOID';
  weightGrams: number | null;
  notes: string | null;
  printedCount: number;
  lastPrintedAt: string | null;
  packedAt: string | null;
  dispatchedAt: string | null;
  createdAt: string;
  orderNumber: string;
  orderStatus: string;
  fulfilment: 'PICKUP' | 'DELIVERY';
  customerName: string;
  customerPhone: string;
  itemCount: number;
};

// Task 54 — full parcel payload (the label's data; all order-snapshot fields).
type ParcelDetail = {
  id: string;
  code: string;
  status: 'CREATED' | 'PACKED' | 'DISPATCHED' | 'VOID';
  weightGrams: number | null;
  notes: string | null;
  printedCount: number;
  lastPrintedAt: string | null;
  packedAt: string | null;
  dispatchedAt: string | null;
  createdAt: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  fulfilment: 'PICKUP' | 'DELIVERY';
  customerName: string;
  customerPhone: string;
  address: string | null;
  branchName: string | null;
  deliveryZoneName: string | null;
  note: string | null;
  itemCount: number;
  itemsTotal: number;
  items: { name: string; quantity: number }[];
  packedByName: string | null;
  createdByName: string | null;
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

// Stage 7 — coupons (admin management list row).
type CouponRow = {
  id: string;
  code: string;
  type: 'PERCENT' | 'FIXED';
  value: number;
  minOrderP: number;
  startsAt: string | null;
  endsAt: string | null;
  maxRedemptions: number | null;
  redeemedCount: number;
  active: boolean;
  note: string | null;
  createdAt: string;
};

// Stage 7 — reviews moderation row.
type ReviewRow = {
  id: string;
  productName: string;
  productSlug: string | null;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  verifiedPurchase: boolean;
  createdAt: string;
};

// Stage 7 — return request queue row.
type ReturnRow = {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string;
  items: { name: string; quantity: number }[];
  reason: string;
  status: 'OPEN' | 'RESOLVED' | 'REJECTED';
  staffNote: string | null;
  orderTotal: number;
  paymentMethod: string;
  createdAt: string;
};

// Stage 7 — homepage content (Setting 'shop_home').
type HomeContent = {
  heroTitle: string | null;
  heroText: string | null;
  announcement: string | null;
  featuredTitle: string | null;
};

// Stage 7 — analytics overview payload.
type AnalyticsData = {
  totals: { orders: number; byStatus: Record<string, number>; byFulfilment: { PICKUP: number; DELIVERY: number } };
  last30: { placed: number; placedRevenue: number; completed: number; completedRevenue: number; avgOrder: number | null };
  topProducts: { name: string; quantity: number; revenue: number }[];
  coupons: { code: string; redemptions: number; discountTotal: number }[];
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
            ? 'Publish products to the public storefront, manage slugs, prices, SEO copy and images, work the online order queue, price delivery zones and coupons, moderate reviews and edit the homepage.'
            : 'Work the online order queue and customer return requests — confirm, prepare and hand over customer orders.'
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
            {canViewOrders && <TabsTrigger value="parcels"><Package className="mr-1.5 inline h-4 w-4" />Parcels</TabsTrigger>}
            {canViewOrders && <TabsTrigger value="returns"><Undo2 className="mr-1.5 inline h-4 w-4" />Returns</TabsTrigger>}
            {canViewOrders && <TabsTrigger value="overview"><BarChart3 className="mr-1.5 inline h-4 w-4" />Overview</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="products">Products</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="categories">Categories</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="bundles"><Layers className="mr-1.5 inline h-4 w-4" />Bundles</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="flash"><Zap className="mr-1.5 inline h-4 w-4" />Flash Sales</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="delivery"><Truck className="mr-1.5 inline h-4 w-4" />Delivery</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="coupons"><Tag className="mr-1.5 inline h-4 w-4" />Coupons</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="reviews"><MessageSquare className="mr-1.5 inline h-4 w-4" />Reviews</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="homepage">Homepage</TabsTrigger>}
            {canViewCatalog && <TabsTrigger value="support"><MessageCircle className="mr-1.5 inline h-4 w-4" />Support</TabsTrigger>}
          </TabsList>
          {canViewOrders && (
            <TabsContent value="orders" className="mt-4">
              <OrdersPanel canManage={canManageOrders} />
            </TabsContent>
          )}
          {canViewOrders && (
            <TabsContent value="parcels" className="mt-4">
              <ParcelsPanel canManage={canManageOrders} />
            </TabsContent>
          )}
          {canViewOrders && (
            <TabsContent value="returns" className="mt-4">
              <ReturnsPanel canManage={canManageOrders} />
            </TabsContent>
          )}
          {canViewOrders && (
            <TabsContent value="overview" className="mt-4">
              <OverviewPanel />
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
            <TabsContent value="bundles" className="mt-4">
              <BundlesPanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="flash" className="mt-4">
              <FlashSalesPanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="delivery" className="mt-4">
              <DeliveryZonesPanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="coupons" className="mt-4">
              <CouponsPanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="reviews" className="mt-4">
              <ReviewsPanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="homepage" className="mt-4">
              <HomepagePanel canManage={canManage} />
            </TabsContent>
          )}
          {canViewCatalog && (
            <TabsContent value="support" className="mt-4">
              <SupportPanel canManage={canManage} />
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
          <Money minor={Math.max(0, o.itemsTotal + (o.deliveryFee ?? 0) - (o.discountAmount ?? 0) - (o.promotionDiscount ?? 0))} />
          {o.promotionDiscount > 0 ? (
            <span className="text-[10px] font-semibold text-emerald-700">promo −<Money minor={o.promotionDiscount} /></span>
          ) : null}
          {o.discountAmount > 0 ? (
            <span className="text-[10px] font-semibold text-emerald-700">{o.couponCode} −<Money minor={o.discountAmount} /></span>
          ) : o.deliveryFee > 0 && o.promotionDiscount === 0 ? (
            <span className="text-[10px] font-semibold text-muted-foreground">incl. delivery</span>
          ) : null}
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
      key: 'parcel',
      header: 'Parcel',
      render: (o) =>
        o.parcel ? (
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold">{o.parcel.code}</p>
            <p className={`text-[10px] font-semibold ${o.parcel.status === 'VOID' ? 'text-rose-600' : o.parcel.status === 'DISPATCHED' ? 'text-emerald-700' : o.parcel.status === 'PACKED' ? 'text-sky-700' : 'text-amber-700'}`}>
              {o.parcel.status[0] + o.parcel.status.slice(1).toLowerCase()}
            </p>
          </div>
        ) : (
          <span className="text-[11px] text-muted-foreground">—</span>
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
  // Task 54 — packaging + receipt state.
  const [packOpen, setPackOpen] = useState(false);
  const [packWeight, setPackWeight] = useState('');
  const [packNotes, setPackNotes] = useState('');
  const [parcelBusy, setParcelBusy] = useState(false);
  const [labelParcelId, setLabelParcelId] = useState<string | null>(null);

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

  // Task 54 — create the ONE parcel for this order (weight/notes optional).
  const createParcel = async () => {
    setParcelBusy(true);
    try {
      await apiPost<unknown>('/api/ecommerce/parcels', {
        orderId: id,
        ...(packWeight.trim() ? { weightGrams: Number(packWeight.trim()) } : {}),
        ...(packNotes.trim() ? { notes: packNotes.trim() } : {}),
      });
      // The order detail re-fetches the parcel through its relation — a
      // re-load keeps the dialog honest with one call.
      await load();
      setPackOpen(false);
      setPackWeight('');
      setPackNotes('');
      toast({
        title: 'Parcel created',
        description: 'Print its label and paste it on the packaging.',
      });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not create the parcel', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setParcelBusy(false);
    }
  };

  // Task 54 — pack / dispatch the parcel from the order detail.
  const parcelAction = async (action: 'PACK' | 'DISPATCH') => {
    if (!order?.parcel) return;
    setParcelBusy(true);
    try {
      await apiPatch<unknown>(`/api/ecommerce/parcels/${order.parcel.id}`, { action });
      await load();
      onChanged();
      toast({
        title: action === 'PACK' ? 'Parcel packed' : 'Parcel dispatched',
        description: action === 'PACK' ? 'Seal it and put the label on.' : 'Recorded — the customer sees it on their order.',
      });
    } catch (e) {
      toast({ title: 'Could not update the parcel', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setParcelBusy(false);
    }
  };

  // Task 54 — print this online order's receipt (A4). Same honest layout the
  // customer sees in their account; window-level print through an iframe.
  const printReceiptSheet = () => {
    if (!order) return;
    const o = order;
    const e = escapeHtml;
    const m = (n: number) => formatMoney(n, o.org?.currencySymbol || 'GH₵');
    const total = Math.max(0, o.itemsTotal + o.deliveryFee - o.discountAmount - (o.promotionDiscount ?? 0));
    const itemRows = o.items.map((it) => `
      <tr><td style="padding:7px 8px;border-bottom:1px solid #e5e7eb">${e(it.name)}</td>
      <td style="padding:7px 8px;border-bottom:1px solid #e5e7eb;text-align:right">${m(it.unitPrice)}</td>
      <td style="padding:7px 8px;border-bottom:1px solid #e5e7eb;text-align:right">${it.quantity}</td>
      <td style="padding:7px 8px;border-bottom:1px solid #e5e7eb;text-align:right;font-weight:600">${m(it.lineTotal)}</td></tr>`).join('');
    const promoNames = (() => {
      try {
        const parsed = o.promotionsApplied ? JSON.parse(o.promotionsApplied) : [];
        if (!Array.isArray(parsed)) return [];
        return [...new Set(parsed.filter((p) => p && typeof p.name === 'string').map((p) => p.name))];
      } catch {
        return [];
      }
    })();
    const totals = [
      ['Items total', m(o.itemsTotal)],
      ...(o.promotionDiscount > 0 ? [[`Promotions${promoNames.length ? ` — ${e(promoNames.join(', '))}` : ''}`, `&minus;${m(o.promotionDiscount)}`]] : []),
      ...(o.discountAmount > 0 ? [[`Coupon${o.couponCode ? ` — ${e(o.couponCode)}` : ''}`, `&minus;${m(o.discountAmount)}`]] : []),
      ...(o.deliveryFee > 0 ? [[`Delivery${o.deliveryZoneName ? ` — ${e(o.deliveryZoneName)}` : ''}`, m(o.deliveryFee)]] : []),
      ['Total', m(total)],
    ].map(([k, v]) => `<tr><td style="padding:4px 8px">${k}</td><td style="padding:4px 8px;text-align:right">${v}</td></tr>`).join('');
    const footers = [...customFooterLines(o.org?.receiptFooter), BRAND_CREDIT]
      .map((l) => `<div style="font-size:11px;color:#374151;margin-top:4px">${e(l)}</div>`).join('');
    browserPrintHtml(`
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#111">
        <div style="text-align:center;border-bottom:2px solid #111;padding-bottom:10px">
          <img src="/brand/logo-emblem-192.png" alt="" style="height:64px" />
          <div style="font-size:22px;font-weight:800;margin-top:4px">${e(o.org?.name ?? '')}</div>
          <div style="font-size:11px;letter-spacing:2px;color:#047857;font-weight:700">ONLINE SHOP — ORDER RECEIPT</div>
          ${o.org?.address ? `<div style="font-size:11px;color:#4b5563">${e(o.org.address)}</div>` : ''}
          ${o.org?.phone ? `<div style="font-size:11px;color:#4b5563">Tel: ${e(o.org.phone)}</div>` : ''}
        </div>
        <table style="width:100%;font-size:12px;margin-top:10px">
          <tr><td style="padding:2px 8px;color:#6b7280">Receipt / order no.</td><td style="padding:2px 8px;text-align:right;font-weight:700">${e(o.number)}</td></tr>
          <tr><td style="padding:2px 8px;color:#6b7280">Date placed</td><td style="padding:2px 8px;text-align:right">${new Date(o.createdAt).toLocaleString('en-GB')}</td></tr>
          <tr><td style="padding:2px 8px;color:#6b7280">Customer</td><td style="padding:2px 8px;text-align:right">${e(o.customerName)} · ${e(o.customerPhone)}</td></tr>
          <tr><td style="padding:2px 8px;color:#6b7280">Fulfilment</td><td style="padding:2px 8px;text-align:right">${o.fulfilment === 'DELIVERY' ? `Delivery${o.address ? ` — ${e(o.address)}` : ''}` : `Pickup${o.branch ? ` — ${e(o.branch.name)}` : ''}`}</td></tr>
          <tr><td style="padding:2px 8px;color:#6b7280">Payment</td><td style="padding:2px 8px;text-align:right">${o.paymentMethod === 'PAYSTACK' ? (o.paymentStatus === 'PAID' ? 'Paid online · verified' : 'Online payment pending') : (o.paymentStatus === 'PAID' ? 'Paid at handover' : 'Due on ' + (o.fulfilment === 'DELIVERY' ? 'delivery' : 'collection'))}</td></tr>
          ${o.parcel ? `<tr><td style="padding:2px 8px;color:#6b7280">Parcel</td><td style="padding:2px 8px;text-align:right;font-family:monospace">${e(o.parcel.code)}</td></tr>` : ''}
        </table>
        <table style="width:100%;font-size:12px;margin-top:12px;border-collapse:collapse">
          <thead><tr style="background:#f3f4f6;font-size:11px;text-transform:uppercase;color:#6b7280">
            <th style="padding:6px 8px;text-align:left">Item</th><th style="padding:6px 8px;text-align:right">Unit</th><th style="padding:6px 8px;text-align:right">Qty</th><th style="padding:6px 8px;text-align:right">Total</th>
          </tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
        <table style="width:56%;margin-left:44%;margin-top:10px;font-size:12px">${totals}</table>
        <div style="text-align:center;border-top:1px dashed #9ca3af;margin-top:22px;padding-top:10px">
          <div style="font-size:14px;font-weight:700">Thank you for shopping with us!</div>
          ${footers}
        </div>
      </div>
    `);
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
            {/* Task 54 — the receipt printout (also for COMPLETED orders:
                staff hand a printed receipt with the parcel). */}
            {order.status !== 'CANCELLED' && (
              <Button size="sm" variant="outline" onClick={printReceiptSheet}>
                <Printer className="h-4 w-4" /> Print receipt
              </Button>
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

          {/* Task 54 — PACKAGING: the parcel workflow on this order. The label
              carries the customer + order details through the parcel relation. */}
          {order.status !== 'CANCELLED' && !order.parcel && (
            <div className="rounded-lg border border-gold-300 bg-gold-50/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gold-900">
                Packaging
              </p>
              <p className="mt-1 text-xs leading-relaxed text-gold-900/80">
                No parcel yet. Create the parcel for this order, print its label (barcode + QR) and paste it on the packaging —
                the label carries the customer, address and items of this order.
              </p>
              {canManage ? (
                packOpen ? (
                  <div className="mt-2.5 space-y-2.5">
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <Field label="Weight (grams)" hint="Optional">
                        <Input
                          inputMode="numeric"
                          value={packWeight}
                          onChange={(e) => setPackWeight(e.target.value)}
                          placeholder="e.g. 450"
                          className="bg-background"
                          aria-label="Parcel weight in grams"
                        />
                      </Field>
                      <Field label="Staff note" hint="Optional — e.g. Fragile">
                        <Input
                          value={packNotes}
                          onChange={(e) => setPackNotes(e.target.value)}
                          maxLength={300}
                          placeholder="e.g. Handle with care"
                          className="bg-background"
                          aria-label="Parcel note"
                        />
                      </Field>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" disabled={parcelBusy} onClick={() => setPackOpen(false)}>Not now</Button>
                      <Button size="sm" disabled={parcelBusy} className="bg-emerald-600 hover:bg-emerald-700" onClick={() => { void createParcel(); }}>
                        {parcelBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />} Create parcel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2">
                    <Button size="sm" variant="outline" onClick={() => setPackOpen(true)}>
                      <Package className="h-4 w-4" /> Create parcel for this order…
                    </Button>
                  </div>
                )
              ) : null}
            </div>
          )}

          {order.parcel ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                  Packaging — parcel <span className="font-mono normal-case tracking-normal">{order.parcel.code}</span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge2 tone={order.parcel.status === 'DISPATCHED' ? 'green' : order.parcel.status === 'PACKED' ? 'sky' : order.parcel.status === 'VOID' ? 'rose' : 'amber'}>
                    {order.parcel.status[0] + order.parcel.status.slice(1).toLowerCase()}
                  </Badge2>
                  {canManage && order.parcel.status === 'CREATED' && (
                    <Button size="sm" disabled={parcelBusy} onClick={() => { void parcelAction('PACK'); }}>
                      <PackageCheck className="h-4 w-4" /> Mark packed
                    </Button>
                  )}
                  {canManage && order.parcel.status === 'PACKED' && (
                    <Button size="sm" disabled={parcelBusy} onClick={() => { void parcelAction('DISPATCH'); }}>
                      <Truck className="h-4 w-4" /> Mark dispatched
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setLabelParcelId(order.parcel!.id)}>
                    <Printer className="h-4 w-4" /> Label…
                  </Button>
                </div>
              </div>
              <ul className="mt-2 space-y-1 text-xs text-emerald-900/80">
                {order.parcel.weightGrams ? <li>Weight: {order.parcel.weightGrams} g</li> : null}
                {order.parcel.notes ? <li>Note: {order.parcel.notes}</li> : null}
                <li>
                  Label printed {order.parcel.printedCount} time{order.parcel.printedCount === 1 ? '' : 's'}
                  {order.parcel.status === 'PACKED' && order.parcel.packedAt ? ` · packed ${formatDate(order.parcel.packedAt)}` : ''}
                  {order.parcel.status === 'DISPATCHED' && order.parcel.dispatchedAt ? ` · dispatched ${formatDate(order.parcel.dispatchedAt)}` : ''}
                </li>
                {order.parcel.status === 'VOID' ? <li className="text-rose-700">Voided — this order was cancelled.</li> : null}
              </ul>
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
                  {order.promotionDiscount > 0 ? (
                    <tr className="border-t">
                      <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Promotions{(() => {
                          try {
                            const parsed = order.promotionsApplied ? JSON.parse(order.promotionsApplied) : [];
                            const names = Array.isArray(parsed) ? [...new Set(parsed.filter((p: any) => p && typeof p.name === 'string').map((p: any) => p.name))] : [];
                            return names.length ? ` — ${names.join(', ')}` : '';
                          } catch {
                            return '';
                          }
                        })()}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">−<Money minor={order.promotionDiscount} /></td>
                    </tr>
                  ) : null}
                  {order.discountAmount > 0 ? (
                    <tr className="border-t">
                      <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Coupon{order.couponCode ? ` — ${order.couponCode}` : ''}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">−<Money minor={order.discountAmount} /></td>
                    </tr>
                  ) : null}
                  {order.deliveryFee > 0 || order.discountAmount > 0 || order.promotionDiscount > 0 ? (
                    <>
                      {order.deliveryFee > 0 ? (
                        <tr className="border-t">
                          <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Delivery{order.deliveryZoneName ? ` — ${order.deliveryZoneName}` : ''}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums"><Money minor={order.deliveryFee} /></td>
                        </tr>
                      ) : null}
                      <tr className="border-t bg-muted/40">
                        <td colSpan={3} className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Total
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-emerald-700">
                          <Money minor={Math.max(0, order.itemsTotal + order.deliveryFee - order.discountAmount - (order.promotionDiscount ?? 0))} />
                        </td>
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
                ? ` The ${order.deliveryZoneName ? `${order.deliveryZoneName} ` : ''}delivery fee${order.discountAmount > 0 ? ` and the ${order.couponCode} coupon discount` : ''} above were snapshotted at placement and are included in the total.`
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

      {labelParcelId && (
        <ParcelDialog
          parcelId={labelParcelId}
          canManage={canManage}
          onOpenChange={(open) => { if (!open) setLabelParcelId(null); }}
          onChanged={() => { void load(); onChanged(); }}
        />
      )}
    </FormDialog>
  );
}

// ============================== parcels (Task 54) ==============================

function ParcelsPanel({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState('');
  const list = useList<ParcelRow>('/api/ecommerce/parcels', { status: status || undefined }, [status]);
  const [parcelId, setParcelId] = useState<string | null>(null);

  const columns: Column<ParcelRow>[] = [
    {
      key: 'code',
      header: 'Parcel',
      render: (p) => (
        <div>
          <p className="font-mono font-semibold tabular-nums">{p.code}</p>
          <p className="text-[11px] text-muted-foreground">{formatDate(p.createdAt)}</p>
        </div>
      ),
    },
    {
      key: 'order',
      header: 'Order',
      render: (p) => (
        <div className="min-w-0">
          <p className="font-mono text-[12px] font-medium tabular-nums">{p.orderNumber}</p>
          <p className="text-[11px] text-muted-foreground">{p.itemCount} item{p.itemCount === 1 ? '' : 's'} · {ORDER_STATUS_LABEL[p.orderStatus as ShopOrderRow['status']] ?? p.orderStatus}</p>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (p) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{p.customerName}</p>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Phone className="h-3 w-3" aria-hidden /> {p.customerPhone}
          </p>
        </div>
      ),
    },
    {
      key: 'fulfilment',
      header: 'To',
      render: (p) =>
        p.fulfilment === 'DELIVERY' ? (
          <Badge2 tone="navy"><MapPin className="mr-1 inline h-3 w-3" />Delivery</Badge2>
        ) : (
          <Badge2 tone="slate">Pickup</Badge2>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => (
        <div className="space-y-1">
          <Badge2 tone={p.status === 'DISPATCHED' ? 'green' : p.status === 'PACKED' ? 'sky' : p.status === 'VOID' ? 'rose' : 'amber'}>
            {p.status[0] + p.status.slice(1).toLowerCase()}
          </Badge2>
          {p.printedCount > 0 ? (
            <span className="block text-[10px] font-semibold text-muted-foreground">
              {p.printedCount} label{p.printedCount === 1 ? '' : 's'} printed
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (p) => (
        <Button size="sm" variant="outline" onClick={() => setParcelId(p.id)}>
          Open
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter parcels by status">
          {[
            { value: '', label: 'All' },
            { value: 'CREATED', label: 'Created' },
            { value: 'PACKED', label: 'Packed' },
            { value: 'DISPATCHED', label: 'Dispatched' },
            { value: 'VOID', label: 'Voided' },
          ].map((f) => (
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
        <SearchInput value={list.q} onChange={list.setQ} placeholder="Scan or type a parcel code / order number…" />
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
            title="No parcels yet"
            description="Parcels appear here when you pack an online order — create one from the order detail (Orders → Open), then print its barcode + QR label and paste it on the packaging."
          />
        }
      />
      <PaginationBar {...list.pagination} label="parcels" />

      {parcelId && (
        <ParcelDialog
          parcelId={parcelId}
          canManage={canManage}
          onOpenChange={(open) => { if (!open) setParcelId(null); }}
          onChanged={() => list.refresh()}
        />
      )}
    </div>
  );
}

/**
 * Parcel detail + LABEL printing (Task 54). The label is what gets pasted
 * on the packaging: the parcel code as a CODE128 barcode AND as a QR (scan
 * either back into the Parcels search), the customer + address/pickup
 * branch, the order number and its item lines. Prints as an A4 sheet
 * (two copies with a cut line) or a thermal-width strip.
 */
function ParcelDialog({
  parcelId,
  canManage,
  onOpenChange,
  onChanged,
}: {
  parcelId: string;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [pcfg] = usePrinterConfig();
  const [parcel, setParcel] = useState<ParcelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bcRef = useRef<SVGSVGElement>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setParcel(await apiGet<ParcelDetail>(`/api/ecommerce/parcels/${parcelId}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [parcelId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    setQrUrl(null);
    if (!parcel) return;
    let cancelled = false;
    void (async () => {
      try {
        const JsBarcode = (await import('jsbarcode')).default;
        if (bcRef.current) {
          bcRef.current.innerHTML = '';
          JsBarcode(bcRef.current, parcel.code, { format: 'CODE128', width: 1.6, height: 44, displayValue: true, fontSize: 13, margin: 2, lineColor: '#000' });
        }
      } catch { /* barcode preview unavailable */ }
      try {
        const QRCode = await import('qrcode');
        const url = await QRCode.toDataURL(parcel.code, { margin: 1, width: 240 });
        if (!cancelled) setQrUrl(url);
      } catch { /* QR preview unavailable */ }
    })();
    return () => { cancelled = true; };
  }, [parcel?.id, parcel?.code]);

  const doAction = async (action: 'PACK' | 'DISPATCH') => {
    setBusy(true);
    try {
      await apiPatch<unknown>(`/api/ecommerce/parcels/${parcelId}`, { action });
      await load();
      onChanged();
      toast({
        title: action === 'PACK' ? 'Parcel packed' : 'Parcel dispatched',
        description: action === 'PACK' ? 'Seal it and put the label on.' : 'Recorded — the customer sees it on their order.',
      });
    } catch (e) {
      toast({ title: 'Could not update the parcel', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  /** Records an honest label print (counter) — never throws into the print. */
  const recordPrint = async () => {
    try {
      await apiPatch<unknown>(`/api/ecommerce/parcels/${parcelId}`, { action: 'PRINT' });
      await load();
      onChanged();
    } catch {
      /* a failed counter never blocks printing */
    }
  };

  const printA4 = () => {
    if (!parcel) return;
    const p = parcel;
    const e = escapeHtml;
    const bcSvg = bcRef.current?.outerHTML ?? `<div style="font-family:monospace;font-size:12px">${e(p.code)}</div>`;
    const qrImg = qrUrl ? `<img src="${qrUrl}" alt="QR" style="width:26mm;height:26mm" />` : '';
    const itemsList = p.items.map((it) => `<li style="margin:0 0 2px 0">${e(it.name)} &times; ${it.quantity}</li>`).join('');
    const addressBlock =
      p.fulfilment === 'DELIVERY'
        ? `<div style="font-size:12px;margin-top:3px"><strong>DELIVER TO</strong><br/>${e(p.customerName)}<br/>${e(p.address ?? '')}${p.deliveryZoneName ? `<br/>${e(p.deliveryZoneName)}` : ''}<br/>Tel: ${e(p.customerPhone)}</div>`
        : `<div style="font-size:12px;margin-top:3px"><strong>PICKUP</strong> — ${e(p.branchName ?? 'our shop')}<br/>${e(p.customerName)}<br/>Tel: ${e(p.customerPhone)}</div>`;
    const labelHtml = `
      <div style="border:0.4mm dashed #666;padding:5mm;max-width:190mm;margin:0 auto">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6mm">
          <div>
            <div style="font-size:15px;font-weight:800">${e(p.orderNumber)} <span style="color:#047857">· online order</span></div>
            <div style="font-family:monospace;font-size:12px;margin-top:1mm">Parcel ${e(p.code)}${p.weightGrams ? ` · ${p.weightGrams} g` : ''}</div>
          </div>
          <img src="/brand/logo-emblem-192.png" alt="" style="height:12mm" />
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6mm;margin-top:3mm">
          <div style="flex:1;min-width:0">${bcSvg}</div>
          ${qrImg}
        </div>
        ${addressBlock}
        <div style="font-size:11px;margin-top:3mm"><strong>Items (${p.itemCount}):</strong>
          <ul style="margin:1mm 0 0 4mm;padding:0">${itemsList}</ul>
        </div>
        ${p.note ? `<div style="font-size:11px;margin-top:2mm"><strong>Customer note:</strong> ${e(p.note)}</div>` : ''}
        ${p.notes ? `<div style="font-size:11px;margin-top:1mm"><strong>Staff note:</strong> ${e(p.notes)}</div>` : ''}
      </div>`;
    browserPrintHtml(`
      <div style="font-family:Arial,Helvetica,sans-serif;color:#000">
        ${labelHtml}
        <div style="text-align:center;font-size:10px;color:#999;margin:4mm 0">✂ — cut here — a second copy for the customer</div>
        ${labelHtml}
      </div>
    `);
    void recordPrint();
  };

  const printStrip = () => {
    if (!parcel) return;
    const p = parcel;
    const e = escapeHtml;
    const bcSvg = bcRef.current?.outerHTML ?? `<div style="font-family:monospace;font-size:11px">${e(p.code)}</div>`;
    const qrImg = qrUrl ? `<img src="${qrUrl}" alt="QR" style="width:16mm;height:16mm" />` : '';
    const addr = p.fulfilment === 'DELIVERY' ? `${e(p.customerName)} · ${e(p.address ?? '')}` : `Pickup — ${e(p.branchName ?? 'our shop')} · ${e(p.customerName)}`;
    browserPrintHtml(`
      <style>
        .plabel { text-align:center;padding:3mm 0;border-bottom:0.4mm dashed #999;page-break-inside:avoid; }
        .plabel:last-child { border-bottom:none; }
        .mid { display:flex;align-items:center;justify-content:center;gap:3mm;margin:2mm 0; }
        .ord { font-size:12px;font-weight:700; }
        .code { font-family:monospace;font-size:10px;color:#333; }
        .addr { font-size:9.5px;color:#222;padding:0 2mm; }
      </style>
      <div class="plabel">
        <div class="ord">${e(p.orderNumber)} · ${e(p.code)}</div>
        <div class="mid">${bcSvg}${qrImg}</div>
        <div class="addr">${addr} · Tel: ${e(p.customerPhone)}</div>
      </div>
      <div class="plabel">
        <div class="ord">${e(p.orderNumber)} · ${e(p.code)}</div>
        <div class="mid">${bcSvg}${qrImg}</div>
        <div class="addr">${addr} · Tel: ${e(p.customerPhone)}</div>
      </div>
    `, { widthMm: pcfg.paper });
    void recordPrint();
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      wide
      title={parcel ? `Parcel ${parcel.code}` : 'Parcel'}
      description={parcel ? `For online order ${parcel.orderNumber} — ${parcel.fulfilment === 'DELIVERY' ? 'delivery' : 'pickup'}` : undefined}
      footer={
        <>
          {parcel && parcel.status !== 'VOID' && (
            <>
              <Button variant="outline" onClick={printA4}>
                <Printer className="h-4 w-4 mr-1.5" />A4 sheet (2 copies)
              </Button>
              <Button variant="outline" onClick={printStrip}>
                <Printer className="h-4 w-4 mr-1.5" />Thermal strip
              </Button>
            </>
          )}
        </>
      }
    >
      {error ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
      ) : !parcel ? (
        <Loading rows={4} />
      ) : (
        <div className="space-y-5">
          {/* status row */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge2 tone={parcel.status === 'DISPATCHED' ? 'green' : parcel.status === 'PACKED' ? 'sky' : parcel.status === 'VOID' ? 'rose' : 'amber'}>
                {parcel.status[0] + parcel.status.slice(1).toLowerCase()}
              </Badge2>
              <span className="text-xs text-muted-foreground">
                Order {parcel.orderNumber} — {ORDER_STATUS_LABEL[parcel.orderStatus as ShopOrderRow['status']] ?? parcel.orderStatus}
              </span>
            </div>
            {canManage && parcel.status !== 'VOID' && (
              <div className="flex flex-wrap gap-2">
                {parcel.status === 'CREATED' && (
                  <Button size="sm" disabled={busy} onClick={() => { void doAction('PACK'); }}>
                    <PackageCheck className="h-4 w-4" /> Mark packed
                  </Button>
                )}
                {parcel.status === 'PACKED' && (
                  <Button size="sm" disabled={busy} onClick={() => { void doAction('DISPATCH'); }}>
                    <Truck className="h-4 w-4" /> Mark dispatched
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* live label preview */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Label preview — paste on the packaging</p>
            <div className="mt-2 rounded-xl border bg-white p-4 text-slate-900" data-testid="parcel-label-preview">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-sm font-bold tabular-nums">{parcel.orderNumber}</p>
                  <p className="font-mono text-[11px] text-slate-500">Parcel {parcel.code}{parcel.weightGrams ? ` · ${parcel.weightGrams} g` : ''}</p>
                </div>
                <img src="/brand/logo-emblem-192.png" alt="" className="h-10 w-10 rounded-md object-contain" />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-4">
                <svg ref={bcRef} aria-label={`Barcode for ${parcel.code}`} role="img" className="max-w-full" />
                {qrUrl ? (
                  <img src={qrUrl} alt={`QR code for ${parcel.code}`} className="h-20 w-20" />
                ) : (
                  <span className="text-[11px] text-slate-400">QR rendering…</span>
                )}
              </div>
              <div className="mt-3 text-xs">
                <p className="font-bold uppercase tracking-wide text-emerald-700">
                  {parcel.fulfilment === 'DELIVERY' ? 'Deliver to' : 'Pickup'} — {parcel.fulfilment === 'DELIVERY' ? parcel.address ?? '' : parcel.branchName ?? 'our shop'}
                </p>
                <p className="mt-0.5 font-semibold">{parcel.customerName} · {parcel.customerPhone}</p>
                {parcel.fulfilment === 'DELIVERY' && parcel.deliveryZoneName ? <p className="text-slate-500">Area: {parcel.deliveryZoneName}</p> : null}
              </div>
              <ul className="mt-2 list-disc pl-4 text-xs text-slate-600">
                {parcel.items.map((it, i) => (
                  <li key={`${it.name}-${i}`}>{it.name} × {it.quantity}</li>
                ))}
              </ul>
              {parcel.note ? <p className="mt-2 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-600">Customer note: “{parcel.note}”</p> : null}
              {parcel.notes ? <p className="mt-1 text-[11px] text-slate-500">Staff note: {parcel.notes}</p> : null}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              The barcode (CODE128) and QR both encode <span className="font-mono">{parcel.code}</span> — scan either into the Parcels search to find the parcel. Printed {parcel.printedCount} time{parcel.printedCount === 1 ? '' : 's'} so far.
            </p>
          </div>

          {/* trail */}
          <div className="grid gap-3 text-xs sm:grid-cols-2">
            <div className="rounded-lg border p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Timeline</p>
              <ul className="mt-1.5 space-y-1 text-muted-foreground">
                <li>Created {formatDate(parcel.createdAt)}{parcel.createdByName ? ` by ${parcel.createdByName}` : ''}</li>
                {parcel.packedAt ? <li>Packed {formatDate(parcel.packedAt)}{parcel.packedByName ? ` by ${parcel.packedByName}` : ''}</li> : null}
                {parcel.dispatchedAt ? <li>Dispatched {formatDate(parcel.dispatchedAt)}</li> : null}
                {parcel.status === 'VOID' ? <li className="text-rose-600">Voided — the order was cancelled.</li> : null}
              </ul>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Items in this parcel ({parcel.itemCount})</p>
              <ul className="mt-1.5 space-y-1">
                {parcel.items.map((it, i) => (
                  <li key={`${it.name}-${i}`} className="flex justify-between gap-2">
                    <span className="truncate">{it.name}</span>
                    <span className="tabular-nums font-semibold">×{it.quantity}</span>
                  </li>
                ))}
              </ul>
            </div>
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
        <Field label="Zone name" hint="e.g. Tepa Central, Tepa Market & Environs, nearby towns — unique across your zones.">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Tepa Market & Environs" />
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

// ============================== coupons (Stage 7) ==============================

/** ISO date -> datetime-local input value ("" when null). */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function couponValueLabel(c: { type: string; value: number }): string {
  return c.type === 'PERCENT' ? `${(c.value / 100).toFixed(c.value % 100 === 0 ? 0 : 2)}% off` : `${formatMoney(c.value)} off`;
}

function CouponsPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const list = useList<CouponRow>('/api/ecommerce/coupons');
  const [edit, setEdit] = useState<CouponRow | 'new' | null>(null);
  const [remove, setRemove] = useState<CouponRow | null>(null);

  const doRemove = async () => {
    if (!remove) return;
    try {
      const r = await apiDelete<{ deleted: boolean; code: string }>(`/api/ecommerce/coupons/${remove.id}`);
      toast({ title: 'Coupon deleted', description: `${r.code} is gone. Orders that used it keep their snapshotted discount.` });
      setRemove(null);
      list.refresh();
    } catch (e) {
      toast({ title: 'Could not delete the coupon', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<CouponRow>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (c) => (
        <div>
          <p className="font-mono font-semibold tracking-wide">{c.code}</p>
          {c.note ? <p className="max-w-[16rem] truncate text-[11px] text-muted-foreground">{c.note}</p> : null}
        </div>
      ),
    },
    {
      key: 'discount',
      header: 'Discount',
      render: (c) => (
        <div className="text-sm font-semibold text-emerald-700">
          {couponValueLabel(c)}
          {c.minOrderP > 0 ? <span className="block text-[11px] font-normal text-muted-foreground">min. items {formatMoney(c.minOrderP)}</span> : null}
        </div>
      ),
    },
    {
      key: 'window',
      header: 'Window',
      render: (c) => (
        <div className="text-xs text-muted-foreground">
          {c.startsAt ? <span>from {formatDate(c.startsAt)}</span> : <span>from creation</span>}
          <br />
          {c.endsAt ? <span>until {formatDate(c.endsAt)}</span> : <span>no expiry</span>}
        </div>
      ),
    },
    {
      key: 'usage',
      header: 'Used',
      render: (c) => (
        <span className="tabular-nums text-sm">
          {c.redeemedCount}
          {c.maxRedemptions !== null ? ` / ${c.maxRedemptions}` : ' / ∞'}
        </span>
      ),
    },
    {
      key: 'active',
      header: 'Status',
      render: (c) => (c.active ? <Badge2 tone="green">Live at checkout</Badge2> : <Badge2 tone="slate">Paused</Badge2>),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (c) =>
        canManage ? (
          <>
            <Button size="sm" variant="outline" className="mr-1" onClick={() => setEdit(c)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" className="text-rose-600 hover:border-rose-300 hover:text-rose-700" onClick={() => setRemove(c)}>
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
          Coupon codes customers apply at checkout. The discount is validated and snapshotted server-side at placement
          (percentage or fixed amount off the items total) and each code&apos;s usage is counted atomically — capped
          codes can never be over-redeemed.
        </p>
        {canManage && (
          <Button size="sm" onClick={() => setEdit('new')}>
            <Tag className="h-4 w-4" /> Add coupon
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
            title="No coupons yet"
            description="Checkout simply skips the coupon field's discount. Create a code (e.g. WELCOME5 for 5% off) and customers can apply it at checkout."
          />
        }
      />
      <PaginationBar {...list.pagination} label="coupons" />

      {edit && (
        <CouponEditDialog
          coupon={edit}
          onOpenChange={(o) => { if (!o) setEdit(null); }}
          onSaved={() => { setEdit(null); list.refresh(); }}
        />
      )}

      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => { if (!o) setRemove(null); }}
        title={`Delete “${remove?.code ?? ''}”?`}
        description="Placed orders keep their snapshotted code + discount — only future checkouts lose this coupon."
        confirmLabel="Delete coupon"
        destructive
        onConfirm={doRemove}
      />
    </div>
  );
}

function CouponEditDialog({
  coupon,
  onOpenChange,
  onSaved,
}: {
  coupon: CouponRow | 'new';
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const c = coupon === 'new' ? null : coupon;
  const [code, setCode] = useState(c?.code ?? '');
  const [type, setType] = useState<'PERCENT' | 'FIXED'>(c?.type ?? 'PERCENT');
  const [percent, setPercent] = useState(c && c.type === 'PERCENT' ? String(c.value / 100) : '5');
  const [fixed, setFixed] = useState(c && c.type === 'FIXED' ? c.value : 0);
  const [minOrderP, setMinOrderP] = useState(c?.minOrderP ?? 0);
  const [startsAt, setStartsAt] = useState(toLocalInput(c?.startsAt ?? null));
  const [endsAt, setEndsAt] = useState(toLocalInput(c?.endsAt ?? null));
  const [cap, setCap] = useState(c?.maxRedemptions !== null && c?.maxRedemptions !== undefined ? String(c.maxRedemptions) : '');
  const [active, setActive] = useState(c?.active ?? true);
  const [note, setNote] = useState(c?.note ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode.length < 3 || cleanCode.length > 32 || !/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(cleanCode)) {
      toast({ title: 'Invalid code', description: 'Codes are 3–32 characters of letters, numbers, dashes or underscores.', variant: 'destructive' });
      return;
    }
    let value: number;
    if (type === 'PERCENT') {
      const pct = Number(percent);
      if (!Number.isFinite(pct) || pct < 1 || pct > 99) {
        toast({ title: 'Invalid percentage', description: 'A percentage coupon must be between 1% and 99%.', variant: 'destructive' });
        return;
      }
      value = Math.round(pct * 100);
    } else {
      if (fixed < 1) {
        toast({ title: 'Invalid amount', description: 'A fixed discount must be at least GH₵ 0.01.', variant: 'destructive' });
        return;
      }
      value = fixed;
    }
    setBusy(true);
    try {
      const payload = {
        code: cleanCode,
        type,
        value,
        minOrderP,
        startsAt: startsAt || null,
        endsAt: endsAt || null,
        maxRedemptions: cap.trim() === '' ? null : Math.max(1, parseInt(cap, 10) || 1),
        active,
        note: note.trim() === '' ? null : note.trim(),
      };
      if (c) {
        await apiPatch(`/api/ecommerce/coupons/${c.id}`, payload);
      } else {
        await apiPost('/api/ecommerce/coupons', payload);
      }
      toast({
        title: c ? 'Coupon saved' : 'Coupon added',
        description: `${cleanCode} — ${couponValueLabel({ type, value })}. ${active ? 'Live at checkout.' : 'Paused.'}`,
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
      icon={<Tag className="h-5 w-5" />}
      title={c ? `Coupon — ${c.code}` : 'Add a coupon'}
      description="Customers type this code at checkout. The discount applies to the ITEMS total only, is snapshotted at placement, and capped codes are claimed atomically so they can never be over-redeemed."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{c ? 'Save coupon' : 'Add coupon'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Code" hint="Shown to customers as they type it — letters, numbers, dashes, underscores.">
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={32} placeholder="e.g. WELCOME5" className="font-mono uppercase" />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Discount type" hint="Percentage of the items total, or a fixed amount off it.">
            <div className="flex gap-2" role="group" aria-label="Discount type">
              <button
                type="button"
                aria-pressed={type === 'PERCENT'}
                onClick={() => setType('PERCENT')}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition ${type === 'PERCENT' ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-border hover:border-emerald-300'}`}
              >
                Percentage
              </button>
              <button
                type="button"
                aria-pressed={type === 'FIXED'}
                onClick={() => setType('FIXED')}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition ${type === 'FIXED' ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-border hover:border-emerald-300'}`}
              >
                Fixed amount
              </button>
            </div>
          </Field>
          {type === 'PERCENT' ? (
            <Field label="Percentage off (%)" hint="1–99 percent, off the items total (never the delivery fee).">
              <Input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="5" />
            </Field>
          ) : (
            <Field label="Amount off (GHS)" hint="Fixed amount off the items total — clamped so it can never exceed what the items cost.">
              <MoneyInput value={fixed} onChange={setFixed} placeholder="0.00" />
            </Field>
          )}
        </div>

        <Field label="Minimum items total (GHS, optional)" hint="The coupon only applies when the items total reaches this amount.">
          <MoneyInput value={minOrderP} onChange={setMinOrderP} placeholder="0.00" />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts (optional)" hint="Empty = effective immediately.">
            <Input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>
          <Field label="Ends (optional)" hint="Empty = no expiry.">
            <Input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Usage cap (optional)" hint="Total redemptions allowed across all customers. Empty = unlimited.">
            <Input inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^0-9]/g, ''))} placeholder="e.g. 100" />
          </Field>
          <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Live at checkout</p>
              <p className="text-xs text-muted-foreground">Paused codes validate nowhere.</p>
            </div>
            <Switch checked={active} onCheckedChange={setActive} />
          </div>
        </div>

        <Field label="Admin note (optional)" hint="Never shown to customers — e.g. the campaign this code belongs to.">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Easter promo — radio campaign" />
        </Field>
      </div>
    </FormDialog>
  );
}

// ============================== reviews (Stage 7) ==============================

const REVIEW_FILTERS = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: '', label: 'All' },
];

function ReviewsPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [status, setStatus] = useState('PENDING');
  const list = useList<ReviewRow>('/api/ecommerce/reviews', { status: status || undefined }, [status]);
  const [remove, setRemove] = useState<ReviewRow | null>(null);

  // The reviews master switch (ShopConfig 'ecommerce' Setting) — OFF by
  // default; ON only while the shop itself is on (server enforces).
  const [reviewsOn, setReviewsOn] = useState<boolean | null>(null);
  const [switchBusy, setSwitchBusy] = useState(false);
  const loadSwitch = useCallback(async () => {
    try {
      const s = await apiGet<{ enabled: boolean; reviewsEnabled: boolean }>('/api/ecommerce/catalog/settings');
      setReviewsOn(s.reviewsEnabled);
    } catch { setReviewsOn(null); }
  }, []);
  useEffect(() => { loadSwitch(); }, [loadSwitch]);

  const toggleReviews = async (on: boolean) => {
    setSwitchBusy(true);
    try {
      const r = await apiPatch<{ enabled: boolean; reviewsEnabled: boolean }>('/api/ecommerce/catalog/settings', { reviewsEnabled: on });
      setReviewsOn(r.reviewsEnabled);
      toast({
        title: r.reviewsEnabled ? 'Reviews switched on' : 'Reviews switched off',
        description: r.reviewsEnabled
          ? 'Product pages now show approved reviews and accept new ones from signed-in customers.'
          : 'Product pages hide the reviews section entirely — submissions are refused until it is back on.',
      });
    } catch (e) {
      toast({ title: 'Could not change the reviews switch', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setSwitchBusy(false);
    }
  };

  const moderate = async (r: ReviewRow, to: 'APPROVED' | 'REJECTED') => {
    try {
      await apiPatch(`/api/ecommerce/reviews/${r.id}`, { status: to });
      toast({
        title: to === 'APPROVED' ? 'Review approved' : 'Review rejected',
        description: to === 'APPROVED'
          ? `Now shown on the ${r.productName} page.`
          : 'Hidden from the product page; it stays here for the record.',
      });
      list.refresh();
    } catch (e) {
      toast({ title: 'Moderation failed', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const doRemove = async () => {
    if (!remove) return;
    try {
      await apiDelete(`/api/ecommerce/reviews/${remove.id}`);
      toast({ title: 'Review deleted' });
      setRemove(null);
      list.refresh();
    } catch (e) {
      toast({ title: 'Could not delete the review', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<ReviewRow>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{r.productName}</p>
          <p className="text-[11px] text-muted-foreground">{formatDate(r.createdAt)}</p>
        </div>
      ),
    },
    {
      key: 'author',
      header: 'By',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{r.authorName}</p>
          {r.verifiedPurchase ? <span className="text-[10px] font-bold text-emerald-700">Verified purchase</span> : null}
        </div>
      ),
    },
    {
      key: 'rating',
      header: 'Rating',
      render: (r) => (
        <span className="text-sm text-amber-500" aria-label={`${r.rating} of 5`}>
          {'★'.repeat(r.rating)}<span className="text-muted-foreground/40">{'★'.repeat(5 - r.rating)}</span>
        </span>
      ),
    },
    {
      key: 'review',
      header: 'Review',
      render: (r) => (
        <div className="min-w-0 max-w-sm">
          {r.title ? <p className="truncate text-sm font-semibold">{r.title}</p> : null}
          <p className="line-clamp-2 text-xs text-muted-foreground" title={r.body}>{r.body}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) =>
        r.status === 'APPROVED' ? <Badge2 tone="green">Approved</Badge2> : r.status === 'REJECTED' ? <Badge2 tone="rose">Rejected</Badge2> : <Badge2 tone="amber">Pending</Badge2>,
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (r) =>
        canManage ? (
          <>
            {r.status !== 'APPROVED' ? (
              <Button size="sm" variant="outline" className="mr-1 text-emerald-700 hover:border-emerald-300" onClick={() => moderate(r, 'APPROVED')}>
                Approve
              </Button>
            ) : null}
            {r.status !== 'REJECTED' ? (
              <Button size="sm" variant="outline" className="mr-1 text-amber-700 hover:border-amber-300" onClick={() => moderate(r, 'REJECTED')}>
                Reject
              </Button>
            ) : null}
            <Button size="sm" variant="outline" className="text-rose-600 hover:border-rose-300 hover:text-rose-700" onClick={() => setRemove(r)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        ) : null,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
        <div>
          <p className="text-sm font-medium">Reviews on the storefront</p>
          <p className="text-xs text-muted-foreground">
            {reviewsOn === null
              ? 'Loading…'
              : reviewsOn
                ? 'Product pages show approved reviews and accept submissions from signed-in customers.'
                : 'Product pages hide the reviews section. Switch it on when you are ready to accept and moderate reviews.'}
          </p>
        </div>
        {canManage ? (
          <Switch checked={reviewsOn === true} disabled={switchBusy || reviewsOn === null} onCheckedChange={(v) => toggleReviews(v)} aria-label="Reviews master switch" />
        ) : (
          <Badge2 tone={reviewsOn ? 'green' : 'slate'}>{reviewsOn ? 'On' : 'Off'}</Badge2>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter reviews by status">
          {REVIEW_FILTERS.map((f) => (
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
        <p className="text-xs text-muted-foreground">Only approved reviews ever appear on the product pages.</p>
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
            title={status === 'PENDING' ? 'No reviews waiting' : 'No reviews in this view'}
            description="Submissions from signed-in customers land here first — approve the good ones, reject the rest."
          />
        }
      />
      <PaginationBar {...list.pagination} label="reviews" />

      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => { if (!o) setRemove(null); }}
        title={`Delete ${remove?.authorName}'s review?`}
        description="This removes the review entirely (spam cleanup). Rejected reviews stay on record instead — reject is usually better."
        confirmLabel="Delete review"
        destructive
        onConfirm={doRemove}
      />
    </div>
  );
}

// ============================== homepage (Stage 7) ==============================

function HomepagePanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [content, setContent] = useState<HomeContent | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiGet<HomeContent>('/api/ecommerce/homepage')
      .then(setContent)
      .catch(() => setContent({ heroTitle: null, heroText: null, announcement: null, featuredTitle: null }));
  }, []);

  const save = async () => {
    if (!content) return;
    setBusy(true);
    try {
      const saved = await apiPut<HomeContent>('/api/ecommerce/homepage', content);
      setContent(saved);
      toast({ title: 'Homepage content saved', description: 'The public shop homepage shows your copy immediately — empty fields fall back to the built-in default.' });
    } catch (e) {
      toast({ title: 'Save failed', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (!content) {
    return <Loading />;
  }

  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Edit what the public homepage says. Every field is optional — an empty field falls back to the built-in copy,
        and the announcement strip disappears entirely when cleared. No placeholder banners: only what you write here
        is shown.
      </p>

      <Field label="Hero headline" hint="The big line over the homepage (empty = “Everything you love about our shops — online.”)">
        <Input
          value={content.heroTitle ?? ''}
          onChange={(e) => setContent({ ...content, heroTitle: e.target.value })}
          maxLength={120}
          disabled={!canManage}
          placeholder="e.g. Quality goods, fair prices — delivered to your door."
        />
      </Field>

      <Field label="Hero text" hint="One or two sentences under the headline (empty = the default browse-and-order copy).">
        <Textarea
          rows={3}
          value={content.heroText ?? ''}
          onChange={(e) => setContent({ ...content, heroText: e.target.value })}
          maxLength={400}
          disabled={!canManage}
          placeholder="e.g. Order online and pay on delivery anywhere in Tepa — we confirm every order by phone."
        />
      </Field>

      <Field label="Announcement strip" hint="A short line shown under the shop header — e.g. a promo or holiday hours. Empty = no strip.">
        <Input
          value={content.announcement ?? ''}
          onChange={(e) => setContent({ ...content, announcement: e.target.value })}
          maxLength={160}
          disabled={!canManage}
          placeholder="e.g. Free delivery within Tepa on orders over GH₵ 200!"
        />
      </Field>

      <Field label="Featured section title" hint="The heading over your featured products (empty = “Featured”).">
        <Input
          value={content.featuredTitle ?? ''}
          onChange={(e) => setContent({ ...content, featuredTitle: e.target.value })}
          maxLength={80}
          disabled={!canManage}
          placeholder="e.g. This week's picks"
        />
      </Field>

      {canManage ? (
        <Button onClick={save} disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save homepage content
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">View only — ask an administrator for catalog manage permission to edit the homepage.</p>
      )}
    </div>
  );
}

// ============================== returns (Stage 7) ==============================

const RETURN_FILTERS = [
  { value: 'OPEN', label: 'Open' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: '', label: 'All' },
];

function ReturnsPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [status, setStatus] = useState('OPEN');
  const list = useList<ReturnRow>('/api/ecommerce/returns', { status: status || undefined }, [status]);
  const [resolve, setResolve] = useState<ReturnRow | null>(null);

  const columns: Column<ReturnRow>[] = [
    {
      key: 'order',
      header: 'Order',
      render: (r) => (
        <div className="min-w-0">
          <p className="font-semibold tabular-nums">{r.orderNumber}</p>
          <p className="text-[11px] text-muted-foreground">
            {formatDate(r.createdAt)} · {r.paymentMethod === 'PAYSTACK' ? 'paid online' : 'COD'}
          </p>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{r.customerName}</p>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Phone className="h-3 w-3" aria-hidden /> {r.customerPhone}
          </p>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Items',
      render: (r) => (
        <div className="min-w-0 max-w-[16rem]">
          {r.items.map((i, idx) => (
            <p key={idx} className="truncate text-xs">{i.name} ×{i.quantity}</p>
          ))}
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (r) => (
        <p className="min-w-0 max-w-[16rem] truncate text-xs text-muted-foreground" title={r.reason}>
          {r.reason}
        </p>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) =>
        r.status === 'RESOLVED' ? <Badge2 tone="green">Resolved</Badge2> : r.status === 'REJECTED' ? <Badge2 tone="rose">Rejected</Badge2> : <Badge2 tone="amber">Open</Badge2>,
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (r) =>
        canManage && r.status === 'OPEN' ? (
          <Button size="sm" variant="outline" onClick={() => setResolve(r)}>
            Process
          </Button>
        ) : r.staffNote ? (
          <span className="block max-w-[12rem] truncate text-[11px] text-muted-foreground" title={r.staffNote}>
            “{r.staffNote}”
          </span>
        ) : null,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter return requests by status">
          {RETURN_FILTERS.map((f) => (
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
        <p className="max-w-xl text-xs text-muted-foreground">
          Goods re-enter stock ONLY through the inspected POS Returns flow; refunds for online-paid orders are
          provider-level (Paystack), COD refunds settle in person. This queue tracks the customer&apos;s request and
          your reply.
        </p>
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
            title={status === 'OPEN' ? 'No open return requests' : 'No return requests in this view'}
            description="Customers request returns from their completed orders' detail page — the request appears here for your team to process."
          />
        }
      />
      <PaginationBar {...list.pagination} label="return requests" />

      {resolve && (
        <ReturnResolveDialog
          request={resolve}
          onOpenChange={(o) => { if (!o) setResolve(null); }}
          onSaved={() => { setResolve(null); list.refresh(); }}
        />
      )}
    </div>
  );
}

function ReturnResolveDialog({
  request,
  onOpenChange,
  onSaved,
}: {
  request: ReturnRow;
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [outcome, setOutcome] = useState<'RESOLVED' | 'REJECTED'>('RESOLVED');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (note.trim().length < 3) {
      toast({ title: 'A note is required', description: 'The customer sees it on their order page (3–400 characters).', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/ecommerce/returns/${request.id}`, { status: outcome, staffNote: note.trim() });
      toast({
        title: outcome === 'RESOLVED' ? 'Return request resolved' : 'Return request rejected',
        description: `${request.customerName} sees your note on order ${request.orderNumber}.`,
      });
      onSaved();
    } catch (e) {
      toast({ title: 'Could not record the decision', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      size="lg"
      icon={<Undo2 className="h-5 w-5" />}
      title={`Return — order ${request.orderNumber}`}
      description={`${request.customerName} requests: ${request.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}. Reason: “${request.reason}”`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Record decision</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
          <p className="font-semibold">Settlement reminders:</p>
          <p>• Restock the goods through POS → Returns (inspected) — never by hand.</p>
          <p>• {request.paymentMethod === 'PAYSTACK' ? 'Paid online: refund via the Paystack dashboard (provider-level), then reconcile.' : 'COD: settle the refund in person when the goods arrive.'}</p>
        </div>

        <Field label="Decision">
          <div className="flex gap-2" role="group" aria-label="Decision">
            <button
              type="button"
              aria-pressed={outcome === 'RESOLVED'}
              onClick={() => setOutcome('RESOLVED')}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition ${outcome === 'RESOLVED' ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-border hover:border-emerald-300'}`}
            >
              Resolved — return accepted
            </button>
            <button
              type="button"
              aria-pressed={outcome === 'REJECTED'}
              onClick={() => setOutcome('REJECTED')}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition ${outcome === 'REJECTED' ? 'border-rose-500 bg-rose-50 text-rose-700' : 'border-border hover:border-rose-300'}`}
            >
              Rejected
            </button>
          </div>
        </Field>

        <Field label="Note for the customer" hint="Shown on their order page — e.g. when to bring the items in, or why the request was declined.">
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} placeholder="e.g. Please bring the items to the shop with your receipt — we will refund you on the spot." />
        </Field>
      </div>
    </FormDialog>
  );
}

// ============================== analytics (Stage 7) ==============================

function OverviewPanel() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<AnalyticsData>('/api/ecommerce/analytics')
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  if (error) {
    return (
      <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (!data) return <Loading />;

  const inFlight = (data.totals.byStatus.PENDING ?? 0) + (data.totals.byStatus.CONFIRMED ?? 0) + (data.totals.byStatus.READY ?? 0);

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted-foreground">
        The online-shop channel at a glance. &ldquo;Placed revenue&rdquo; counts orders placed in the last 30 days
        (cancelled ones excluded — demand, not money in the till); &ldquo;completed revenue&rdquo; counts orders
        COMPLETED in the last 30 days — the money that actually landed. Every figure derives from the same payable
        total the customer pays (items + delivery fee − coupon discount).
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Orders (all time)</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{data.totals.orders}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{inFlight} still in flight</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Placed — last 30 days</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{data.last30.placed}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{formatMoney(data.last30.placedRevenue)} demand (cancelled excluded)</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Completed revenue — 30 days</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{formatMoney(data.last30.completedRevenue)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{data.last30.completed} completed</p>
        </div>
        <div className="rounded-lg border p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Average completed order</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{data.last30.avgOrder !== null ? formatMoney(data.last30.avgOrder) : '—'}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{data.totals.byFulfilment.PICKUP} pickup · {data.totals.byFulfilment.DELIVERY} delivery</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['PENDING', 'CONFIRMED', 'READY', 'COMPLETED', 'CANCELLED'] as const).map((s) => (
          <span key={s} className={`rounded-full border px-3 py-1 text-xs font-semibold`}>
            {ORDER_STATUS_LABEL[s]}: <span className="tabular-nums">{data.totals.byStatus[s] ?? 0}</span>
          </span>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <p className="text-sm font-semibold">Top products (by quantity, cancelled excluded)</p>
          {data.topProducts.length === 0 ? (
            <p className="mt-2 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">No ordered items yet.</p>
          ) : (
            <div className="mt-2 overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Product</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Qty</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topProducts.map((p, i) => (
                    <tr key={i} className="border-t">
                      <td className="max-w-[14rem] truncate px-3 py-2">{p.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.quantity}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">{formatMoney(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div>
          <p className="text-sm font-semibold">Coupon usage (all time)</p>
          {data.coupons.length === 0 ? (
            <p className="mt-2 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">No coupon redemptions yet.</p>
          ) : (
            <div className="mt-2 overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Code</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Used</th>
                    <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Discount given</th>
                  </tr>
                </thead>
                <tbody>
                  {data.coupons.map((c, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-2 font-mono">{c.code}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{c.redemptions}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">−{formatMoney(c.discountTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================== task 56 — shop bundles ==============================

type ShopBundleRow = {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  description: string | null;
  onlineDescription: string | null;
  imageUrl: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  sortOrder: number;
  published: boolean;
  slug: string | null;
  suggestedSlug: string;
  isActive: boolean;
  hasOwnStock: boolean;
  componentCount: number;
  componentSum: number;
  components: { productId: string; productName: string; qty: number; price: number; imageUrl: string | null; published: boolean }[];
};

function BundlesPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [items, setItems] = useState<ShopBundleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<ShopBundleRow | 'new' | null>(null);
  const [remove, setRemove] = useState<ShopBundleRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ items: ShopBundleRow[] }>('/api/ecommerce/bundles');
      setItems(data.items ?? []);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const doRemove = async () => {
    if (!remove) return;
    try {
      const r = await apiDelete<{ deleted: boolean; name: string }>(`/api/ecommerce/bundles/${remove.id}`);
      toast({
        title: 'Bundle deleted',
        description: `${r.name} is gone from the shop and the POS bundle list. Placed orders keep their snapshot lines; open carts re-price on the next read.`,
      });
      setRemove(null);
      load();
    } catch (e) {
      toast({ title: 'Could not delete the bundle', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<ShopBundleRow>[] = [
    {
      key: 'bundle',
      header: 'Bundle',
      render: (b) => (
        <div>
          <p className="font-semibold">{b.name}</p>
          {b.slug ? <p className="font-mono text-[11px] text-muted-foreground">/shop/b/{b.slug}</p> : <p className="text-[11px] text-muted-foreground">no slug yet — mints on publish</p>}
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Bundle price',
      render: (b) => (
        <div className="text-sm font-semibold text-emerald-700">
          {formatMoney(b.price)}
          <span className="block text-[11px] font-normal text-muted-foreground">
            {formatMoney(b.componentSum)} bought separately
            {b.componentSum > b.price ? ` · save ${Math.round(((b.componentSum - b.price) / b.componentSum) * 100)}%` : ''}
          </span>
        </div>
      ),
    },
    {
      key: 'components',
      header: 'Components',
      render: (b) => (
        <div className="max-w-[16rem] text-xs text-muted-foreground">
          <p className="font-medium text-foreground">{b.componentCount} product{b.componentCount === 1 ? '' : 's'}</p>
          <p className="truncate">
            {b.components.slice(0, 2).map((c) => `${c.qty} × ${c.productName}`).join(', ')}
            {b.componentCount > 2 ? ` +${b.componentCount - 2} more` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (b) => (
        <div className="space-y-1">
          {b.published ? <Badge2 tone="green">Published</Badge2> : <Badge2 tone="slate">Hidden</Badge2>}
          {!b.isActive ? <Badge2 tone="rose">POS-inactive</Badge2> : null}
          {b.hasOwnStock ? <Badge2 tone="amber">Own stock — cannot publish</Badge2> : null}
          {b.components.length > 0 && !b.components.every((c) => c.published) ? <Badge2 tone="amber">A component is unpublished</Badge2> : null}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (b) =>
        canManage ? (
          <>
            <Button size="sm" variant="outline" className="mr-1" onClick={() => setEdit(b)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" className="text-rose-600 hover:border-rose-300 hover:text-rose-700" onClick={() => setRemove(b)}>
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
          Multi-item deals sold on the storefront at one bundle price. Stock is depleted per component at sale time — exactly
          like the POS. A bundle appears online only while ALL its component products are published; the compare-at shown to
          customers is the live components sum, and only when the bundle genuinely beats it.
        </p>
        {canManage && (
          <Button size="sm" onClick={() => setEdit('new')}>
            <Layers className="h-4 w-4" /> Add bundle
          </Button>
        )}
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <DataTable
        rows={items}
        columns={columns}
        loading={loading && !error}
        empty={
          <EmptyState
            title="No bundles yet"
            description="Create a bundle — pick real catalogue products, set one deal price, publish it, and customers can add the whole bundle to their cart from its own /b/ page."
          />
        }
      />

      {edit && (
        <BundleEditDialog
          bundle={edit}
          onOpenChange={(o) => { if (!o) setEdit(null); }}
          onSaved={() => { setEdit(null); load(); }}
        />
      )}

      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => { if (!o) setRemove(null); }}
        title={`Delete “${remove?.name ?? ''}”?`}
        description="This removes the bundle from the online shop and the POS bundle list. Placed orders keep their snapshotted lines; guests who had it in a cart see it disappear on their next cart read."
        confirmLabel="Delete bundle"
        destructive
        onConfirm={doRemove}
      />
    </div>
  );
}

function BundleEditDialog({
  bundle,
  onOpenChange,
  onSaved,
}: {
  bundle: ShopBundleRow | 'new';
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const b = bundle === 'new' ? null : bundle;
  const [name, setName] = useState(b?.name ?? '');
  const [price, setPrice] = useState(b?.price ?? 0);
  const [description, setDescription] = useState(b?.description ?? '');
  const [onlineDescription, setOnlineDescription] = useState(b?.onlineDescription ?? '');
  const [imageUrl, setImageUrl] = useState(b?.imageUrl ?? '');
  const [slug, setSlug] = useState(b?.slug ?? b?.suggestedSlug ?? '');
  const [sortOrder, setSortOrder] = useState(String(b?.sortOrder ?? 0));
  const [seoTitle, setSeoTitle] = useState(b?.seoTitle ?? '');
  const [seoDescription, setSeoDescription] = useState(b?.seoDescription ?? '');
  const [published, setPublished] = useState(b?.published ?? false);
  const [busy, setBusy] = useState(false);
  const [components, setComponents] = useState<{ productId: string; productName: string; qty: number; price: number; published: boolean }[]>(
    b ? b.components.map((c) => ({ productId: c.productId, productName: c.productName, qty: c.qty, price: c.price, published: c.published })) : []
  );
  const products = useProductsList();

  const componentSum = components.reduce((n, c) => n + c.price * c.qty, 0);

  function addProduct(p: CatalogProduct) {
    const effective = p.settings.onlinePriceOverride ?? p.retailPrice;
    setComponents((cs) =>
      cs.some((c) => c.productId === p.id)
        ? cs.map((c) => (c.productId === p.id ? { ...c, qty: Math.min(1000, c.qty + 1) } : c))
        : [...cs, { productId: p.id, productName: p.name, qty: 1, price: effective, published: p.settings.published }]
    );
  }

  const save = async () => {
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 120) {
      toast({ title: 'Invalid name', description: 'Bundle names must be 2–120 characters.', variant: 'destructive' });
      return;
    }
    if (price < 1) {
      toast({ title: 'Invalid price', description: 'Set a bundle price greater than zero.', variant: 'destructive' });
      return;
    }
    if (components.length === 0) {
      toast({ title: 'No components', description: 'Add at least one product to the bundle.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: cleanName,
        price,
        description: description.trim() === '' ? null : description.trim(),
        onlineDescription: onlineDescription.trim() === '' ? null : onlineDescription.trim(),
        imageUrl: imageUrl.trim() === '' ? null : imageUrl.trim(),
        seoTitle: seoTitle.trim() === '' ? null : seoTitle.trim(),
        seoDescription: seoDescription.trim() === '' ? null : seoDescription.trim(),
        sortOrder: parseInt(sortOrder, 10) || 0,
        published,
        slug: slug.trim() === '' ? null : slug.trim().toLowerCase(),
        components: components.map((c) => ({ productId: c.productId, qty: c.qty })),
      };
      if (b) {
        await apiPatch(`/api/ecommerce/bundles/${b.id}`, payload);
      } else {
        await apiPost('/api/ecommerce/bundles', payload);
      }
      toast({
        title: b ? 'Bundle saved' : 'Bundle added',
        description: `${cleanName} — ${formatMoney(price)}${componentSum > price ? ` (${formatMoney(componentSum - price)} saving)` : ''}. ${published ? 'Published on the storefront.' : 'Hidden from the storefront.'}`,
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
      icon={<Layers className="h-5 w-5" />}
      title={b ? `Bundle — ${b.name}` : 'Add a bundle'}
      description="One price for the whole deal. The storefront shows the struck-through compare-at only when the components sum is genuinely higher; a component leaving the shop hides the bundle entirely."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{b ? 'Save bundle' : 'Add bundle'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Bundle name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Back-to-school starter pack" maxLength={120} />
          </Field>
          <Field label="Bundle price" required hint={componentSum > 0 ? `${formatMoney(componentSum)} bought separately${componentSum > price ? ` — customers save ${formatMoney(componentSum - price)}` : ''}` : 'The single price for everything inside.'}>
            <MoneyInput value={price} onChange={setPrice} />
          </Field>
        </div>

        <Field label="What's inside" hint="Search your catalogue and add products; the qty is how many of each go into one bundle. Unpublished components hide the bundle from the shop.">
          <SearchInput value={products.q} onChange={products.setQ} placeholder="Search products to add…" />
          <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border">
            {products.loading ? (
              <p className="p-3 text-xs text-muted-foreground">Searching…</p>
            ) : products.items.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">No products match.</p>
            ) : (
              products.items.slice(0, 8).map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatMoney(p.settings.onlinePriceOverride ?? p.retailPrice)}
                      {p.settings.published ? '' : ' · not published yet'}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => addProduct(p)}>
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                </div>
              ))
            )}
          </div>
          {components.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {components.map((c) => (
                <li key={c.productId} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.productName}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatMoney(c.price)} each{c.published ? '' : ' · not published (hides the bundle from the shop!)'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <label className="sr-only" htmlFor={`bundle-qty-${c.productId}`}>Quantity of {c.productName}</label>
                    <Input
                      id={`bundle-qty-${c.productId}`}
                      type="number"
                      min={1}
                      max={1000}
                      value={c.qty}
                      onChange={(e) =>
                        setComponents((cs) =>
                          cs.map((x) => (x.productId === c.productId ? { ...x, qty: Math.min(1000, Math.max(1, Math.floor(Number(e.target.value)) || 1)) } : x))
                        )
                      }
                      className="w-16 text-center"
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600 hover:text-rose-700"
                      aria-label={`Remove ${c.productName}`}
                      onClick={() => setComponents((cs) => cs.filter((x) => x.productId !== c.productId))}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">Nothing in the bundle yet — search and add products above.</p>
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Short description (POS note)">
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Internal/POS description — also the storefront fallback." maxLength={500} />
          </Field>
          <Field label="Storefront marketing copy" hint="Shown on the bundle page. Falls back to the short description.">
            <Textarea rows={3} value={onlineDescription} onChange={(e) => setOnlineDescription(e.target.value)} placeholder="Why customers should grab this deal…" maxLength={1000} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Storefront image URL" hint="Optional. Falls back to the first component's photo.">
            <Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://…" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="URL slug" hint="/shop/b/{slug} — mints from the name on publish.">
              <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder={b?.suggestedSlug ?? 'auto-from-name'} />
            </Field>
            <Field label="Sort order">
              <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
            </Field>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="SEO title">
            <Input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} placeholder="Used by search engines and link previews" maxLength={200} />
          </Field>
          <Field label="SEO description">
            <Input value={seoDescription} onChange={(e) => setSeoDescription(e.target.value)} placeholder="The snippet under the link — also feeds the share message." maxLength={300} />
          </Field>
        </div>

        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <p className="text-sm font-semibold">Published on the storefront</p>
            <p className="text-xs text-muted-foreground">When off, the bundle exists (POS can still sell it) but is hidden online.</p>
          </div>
          <Switch checked={published} onCheckedChange={setPublished} aria-label="Publish bundle to the storefront" />
        </div>
      </div>
    </FormDialog>
  );
}

// ============================== task 56 — flash sales ==============================

type FlashSaleItemRow = {
  productId: string;
  salePrice: number;
  productName: string;
  productImage: string | null;
  productActive: boolean;
  productPublished: boolean;
  regularPrice: number;
};

type FlashSaleRow = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  items: FlashSaleItemRow[];
};

function flashSaleStatus(s: FlashSaleRow): { label: string; tone: 'slate' | 'green' | 'amber' | 'rose' | 'sky' } {
  const now = Date.now();
  const start = new Date(s.startsAt).getTime();
  const end = new Date(s.endsAt).getTime();
  if (!s.isActive) return { label: 'Paused', tone: 'slate' };
  if (now < start) return { label: 'Scheduled', tone: 'sky' };
  if (now > end) return { label: 'Ended', tone: 'slate' };
  return { label: 'Live now', tone: 'rose' };
}

function FlashSalesPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [items, setItems] = useState<FlashSaleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<FlashSaleRow | 'new' | null>(null);
  const [remove, setRemove] = useState<FlashSaleRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet<{ items: FlashSaleRow[] }>('/api/ecommerce/flash-sales');
      setItems(data.items ?? []);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const doRemove = async () => {
    if (!remove) return;
    try {
      const r = await apiDelete<{ deleted: boolean; name: string }>(`/api/ecommerce/flash-sales/${remove.id}`);
      toast({
        title: 'Flash sale deleted',
        description: `${r.name} is gone. Placed orders keep their snapshotted prices; the storefront re-prices to regular immediately.`,
      });
      setRemove(null);
      load();
    } catch (e) {
      toast({ title: 'Could not delete the flash sale', description: errorMessage(e), variant: 'destructive' });
    }
  };

  const columns: Column<FlashSaleRow>[] = [
    {
      key: 'sale',
      header: 'Sale',
      render: (s) => (
        <div>
          <p className="font-semibold">{s.name}</p>
          <p className="text-[11px] text-muted-foreground">{s.items.length} product{s.items.length === 1 ? '' : 's'} on sale</p>
        </div>
      ),
    },
    {
      key: 'window',
      header: 'Window',
      render: (s) => (
        <div className="text-xs text-muted-foreground">
          <span>from {formatDate(s.startsAt)}</span>
          <br />
          <span>until {formatDate(s.endsAt)}</span>
        </div>
      ),
    },
    {
      key: 'cut',
      header: 'Deepest cut',
      render: (s) => {
        const pct = Math.max(
          0,
          ...s.items
            .filter((i) => i.regularPrice > 0)
            .map((i) => Math.round(((i.regularPrice - i.salePrice) / i.regularPrice) * 100))
        );
        return (
          <span className="text-sm font-bold text-rose-600">
            {s.items.length > 0 ? `-${pct}%` : '—'}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => {
        const st = flashSaleStatus(s);
        return <Badge2 tone={st.tone}>{st.label}</Badge2>;
      },
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (s) =>
        canManage ? (
          <>
            <Button size="sm" variant="outline" className="mr-1" onClick={() => setEdit(s)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="outline" className="text-rose-600 hover:border-rose-300 hover:text-rose-700" onClick={() => setRemove(s)}>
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
          Time-window sale prices on real published products. While a sale is LIVE the storefront shows the sale price with the
          struck-through regular, a red discount ribbon and a countdown — and placement snapshots the live price. Prices must be
          genuine discounts; the projection hides anything that stops being one.
        </p>
        {canManage && (
          <Button size="sm" onClick={() => setEdit('new')}>
            <Zap className="h-4 w-4" /> Add flash sale
          </Button>
        )}
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <DataTable
        rows={items}
        columns={columns}
        loading={loading && !error}
        empty={
          <EmptyState
            title="No flash sales yet"
            description="Create a sale window, add published products with a lower price, and the storefront shows a countdown strip the moment the window opens."
          />
        }
      />

      {edit && (
        <FlashSaleEditDialog
          sale={edit}
          onOpenChange={(o) => { if (!o) setEdit(null); }}
          onSaved={() => { setEdit(null); load(); }}
        />
      )}

      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => { if (!o) setRemove(null); }}
        title={`Delete “${remove?.name ?? ''}”?`}
        description="Placed orders keep their snapshotted sale prices; the storefront falls back to the regular prices immediately on the next read."
        confirmLabel="Delete sale"
        destructive
        onConfirm={doRemove}
      />
    </div>
  );
}

function FlashSaleEditDialog({
  sale,
  onOpenChange,
  onSaved,
}: {
  sale: FlashSaleRow | 'new';
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const s = sale === 'new' ? null : sale;
  const [name, setName] = useState(s?.name ?? '');
  const [startsAt, setStartsAt] = useState(s ? toLocalInput(s.startsAt) : toLocalInput(new Date().toISOString()));
  const [endsAt, setEndsAt] = useState(s ? toLocalInput(s.endsAt) : toLocalInput(new Date(Date.now() + 7 * 86_400_000).toISOString()));
  const [active, setActive] = useState(s?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<{ productId: string; productName: string; salePrice: number; regularPrice: number }[]>(
    s ? s.items.map((i) => ({ productId: i.productId, productName: i.productName, salePrice: i.salePrice, regularPrice: i.regularPrice })) : []
  );
  const products = useProductsList();

  function addItem(p: CatalogProduct) {
    if (items.some((i) => i.productId === p.id)) return;
    const regular = p.settings.onlinePriceOverride ?? p.retailPrice;
    setItems((is) => [...is, { productId: p.id, productName: p.name, salePrice: Math.max(1, Math.round(regular * 0.9)), regularPrice: regular }]);
  }

  const save = async () => {
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 120) {
      toast({ title: 'Invalid name', description: 'Give the sale a name customers will see on the strip.', variant: 'destructive' });
      return;
    }
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
      toast({ title: 'Invalid window', description: 'The sale must start before it ends.', variant: 'destructive' });
      return;
    }
    if (items.length === 0) {
      toast({ title: 'No products', description: 'Add at least one product with a sale price.', variant: 'destructive' });
      return;
    }
    if (items.some((i) => i.salePrice < 1 || i.salePrice >= i.regularPrice)) {
      toast({ title: 'Not a discount', description: 'Every sale price must be at least GH₵ 0.01 and below the product\u2019s regular price.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: cleanName,
        startsAt,
        endsAt,
        active,
        items: items.map((i) => ({ productId: i.productId, salePrice: i.salePrice })),
      };
      if (s) {
        await apiPatch(`/api/ecommerce/flash-sales/${s.id}`, payload);
      } else {
        await apiPost('/api/ecommerce/flash-sales', payload);
      }
      toast({
        title: s ? 'Flash sale saved' : 'Flash sale added',
        description: `${cleanName} — ${items.length} product${items.length === 1 ? '' : 's'} on sale, ${formatDate(startsAt)} → ${formatDate(endsAt)}. ${active ? 'Active.' : 'Paused.'}`,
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
      icon={<Zap className="h-5 w-5" />}
      title={s ? `Flash sale — ${s.name}` : 'Add a flash sale'}
      description="A time window carrying lower prices on published products. Outside the window (or when paused) nothing changes — the storefront silently falls back to regular prices."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{s ? 'Save sale' : 'Add sale'}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Sale name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekend Flash Deals" maxLength={120} />
          </Field>
          <Field label="Starts" required>
            <Input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>
          <Field label="Ends" required>
            <Input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </Field>
        </div>

        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <p className="text-sm font-semibold">Active</p>
            <p className="text-xs text-muted-foreground">Paused sales never price, even inside their window.</p>
          </div>
          <Switch checked={active} onCheckedChange={setActive} aria-label="Flash sale active" />
        </div>

        <Field label="Products on sale" hint="Each sale price must be a REAL discount below the product's current regular price.">
          <SearchInput value={products.q} onChange={products.setQ} placeholder="Search published products…" />
          <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border">
            {products.loading ? (
              <p className="p-3 text-xs text-muted-foreground">Searching…</p>
            ) : products.items.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">No products match.</p>
            ) : (
              products.items.slice(0, 8).map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border-b px-3 py-2 last:border-b-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatMoney(p.settings.onlinePriceOverride ?? p.retailPrice)} regular
                      {p.settings.published ? '' : ' · not published yet'}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" disabled={!p.settings.published} onClick={() => addItem(p)}>
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                </div>
              ))
            )}
          </div>
          {items.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {items.map((i) => (
                <li key={i.productId} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{i.productName}</p>
                    <p className="text-[11px] text-muted-foreground">
                      regular {formatMoney(i.regularPrice)} →{' '}
                      <span className="font-semibold text-rose-600">{formatMoney(i.salePrice)}</span>
                      {' '}({Math.round(((i.regularPrice - i.salePrice) / i.regularPrice) * 100)}% off)
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <label className="sr-only" htmlFor={`sale-price-${i.productId}`}>Sale price for {i.productName}</label>
                    <MoneyInput
                      id={`sale-price-${i.productId}`}
                      className="w-28"
                      value={i.salePrice}
                      onChange={(minor) =>
                        setItems((is) => is.map((x) => (x.productId === i.productId ? { ...x, salePrice: minor } : x)))
                      }
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600 hover:text-rose-700"
                      aria-label={`Remove ${i.productName}`}
                      onClick={() => setItems((is) => is.filter((x) => x.productId !== i.productId))}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">Nothing on sale yet — search and add products above.</p>
          )}
        </Field>
      </div>
    </FormDialog>
  );
}

// ======================= Task 61 — WhatsApp Support panel =======================
// The floating click-to-chat button's admin home: master switch, the prefilled
// message customers land in WhatsApp with, and the contact list (label +
// international wa.me number + optional per-contact message override).
type SupportContactDraft = {
  label: string;
  phone: string;
  message: string;
  isActive: boolean;
};

type SupportConfig = {
  enabled: boolean;
  message: string;
  defaultMessage: string;
  contacts: { id: string; label: string; phone: string; message: string | null; isActive: boolean; sortOrder: number }[];
};

function SupportPanel({ canManage }: { canManage: boolean }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [defaultMessage, setDefaultMessage] = useState('');
  const [contacts, setContacts] = useState<SupportContactDraft[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = await apiGet<SupportConfig>('/api/ecommerce/support');
      setEnabled(s.enabled);
      setMessage(s.message ?? '');
      setDefaultMessage(s.defaultMessage ?? '');
      setContacts((s.contacts ?? []).map((c) => ({ label: c.label, phone: c.phone, message: c.message ?? '', isActive: c.isActive })));
    } catch (e) {
      toast({ title: 'Could not load support settings', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const addContact = () => {
    if (contacts.length >= 10) {
      toast({ title: 'Ten contacts is the limit', description: 'Remove one to add another — the shop menu stays short and useful.' });
      return;
    }
    setContacts((cs) => [...cs, { label: '', phone: '', message: '', isActive: true }]);
  };

  const setContact = (i: number, patch: Partial<SupportContactDraft>) =>
    setContacts((cs) => cs.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  const removeContact = (i: number) => setContacts((cs) => cs.filter((_, idx) => idx !== i));
  const moveContact = (i: number, dir: -1 | 1) =>
    setContacts((cs) => {
      const j = i + dir;
      if (j < 0 || j >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const save = async () => {
    // Honest client-side gates first; the server re-validates everything.
    for (const [i, c] of contacts.entries()) {
      if (!c.label.trim() || !c.phone.trim()) {
        toast({ title: 'Contact incomplete', description: `Give contact ${i + 1} a label and a WhatsApp number.`, variant: 'destructive' });
        return;
      }
      if (!/^[0-9]{8,15}$/.test(c.phone.trim())) {
        toast({
          title: 'Invalid WhatsApp number',
          description: `Contact ${i + 1}: use digits only, international form without + (e.g. 233240000000).`,
          variant: 'destructive',
        });
        return;
      }
    }
    if (enabled && !contacts.some((c) => c.isActive)) {
      toast({
        title: 'No active contact',
        description: 'Add at least one active contact before switching the button on — the shop never shows a dead button.',
        variant: 'destructive',
      });
      return;
    }
    setSaving(true);
    try {
      const r = await apiPut<{ message: string }>('/api/ecommerce/support', {
        enabled,
        message: message.trim(),
        contacts: contacts.map((c) => ({
          label: c.label.trim(),
          phone: c.phone.trim(),
          message: c.message.trim() || null,
          isActive: c.isActive,
        })),
      });
      toast({ title: enabled ? 'WhatsApp support saved' : 'Support saved', description: r.message });
      void load();
    } catch (e) {
      toast({ title: 'Could not save support settings', description: errorMessage(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const activeCount = contacts.filter((c) => c.isActive).length;
  const waHref = (phone: string, msg: string) =>
    `https://wa.me/${phone || '…'}?text=${encodeURIComponent(msg.trim() || message.trim() || defaultMessage)}`;

  return (
    <div className="space-y-4">
      <Card className="shadow-sm">
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-semibold">WhatsApp click-to-chat in the online shop</p>
              <p className="text-sm text-muted-foreground mt-0.5">
                A floating WhatsApp button shows on every storefront page. Customers land in a chat with your
                prefilled message — ask about products, orders, deliveries, anything.
              </p>
            </div>
            {canManage ? (
              <div className="flex items-center gap-2">
                <Switch
                  checked={enabled}
                  onCheckedChange={setEnabled}
                  disabled={loading}
                  aria-label="Show the WhatsApp button in the shop"
                />
                <span className="text-sm font-medium">{enabled ? 'On' : 'Off'}</span>
              </div>
            ) : (
              <Badge2 tone={enabled ? 'green' : 'slate'}>{enabled ? 'On' : 'Off'}</Badge2>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Prefilled message customers land with</p>
            <Textarea
              rows={2}
              maxLength={600}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={!canManage || loading}
              placeholder={defaultMessage}
            />
            <p className="text-[11px] text-muted-foreground">
              Leave blank to use the default: “{defaultMessage}”. Each contact can also override this with its own opening line.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Contacts ({contacts.length})</p>
              {canManage && (
                <Button variant="outline" size="sm" onClick={addContact} disabled={loading}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Add contact
                </Button>
              )}
            </div>
            {contacts.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                No contacts yet — add the WhatsApp line(s) customers should chat with (e.g. “Sales desk”, “Madam Akos”).
              </p>
            ) : (
              <ul className="space-y-2">
                {contacts.map((c, i) => (
                  <li key={i} className="rounded-lg border bg-card p-3">
                    <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                      <div>
                        <label className="text-[11px] font-semibold text-muted-foreground" htmlFor={`sup-label-${i}`}>Label (shown to customers)</label>
                        <Input
                          id={`sup-label-${i}`} value={c.label} maxLength={60} disabled={!canManage}
                          onChange={(e) => setContact(i, { label: e.target.value })}
                          placeholder="e.g. Sales desk"
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-muted-foreground" htmlFor={`sup-phone-${i}`}>WhatsApp number (wa.me digits)</label>
                        <Input
                          id={`sup-phone-${i}`} value={c.phone} maxLength={15} disabled={!canManage}
                          onChange={(e) => setContact(i, { phone: e.target.value.replace(/[^0-9]/g, '') })}
                          placeholder="233240000000" inputMode="numeric" className="mt-1"
                        />
                      </div>
                      <div className="flex items-end gap-1.5 pb-0.5">
                        {canManage && (
                          <>
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveContact(i, -1)} disabled={i === 0} aria-label="Move contact up">
                              <ArrowUp className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => moveContact(i, 1)} disabled={i === contacts.length - 1} aria-label="Move contact down">
                              <ArrowDown className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-rose-600 hover:bg-rose-50" onClick={() => removeContact(i)} aria-label="Remove contact">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                      <div>
                        <label className="text-[11px] font-semibold text-muted-foreground" htmlFor={`sup-msg-${i}`}>Opening line for this contact (optional)</label>
                        <Input
                          id={`sup-msg-${i}`} value={c.message} maxLength={600} disabled={!canManage}
                          onChange={(e) => setContact(i, { message: e.target.value })}
                          placeholder={`Default: “${message.trim() || defaultMessage}”`}
                          className="mt-1"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        {canManage && (
                          <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <Switch checked={c.isActive} onCheckedChange={(v) => setContact(i, { isActive: v })} aria-label="Contact active" />
                            Active
                          </label>
                        )}
                        {/^[0-9]{8,15}$/.test(c.phone) ? (
                          <a
                            href={waHref(c.phone, c.message)} target="_blank" rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" /> Test link
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {enabled && activeCount > 0
              ? `Live now: customers see ${activeCount === 1 ? 'one chat contact' : `a menu of ${activeCount} contacts`} — one tap opens WhatsApp with your message ready to send.`
              : enabled
                ? 'On, but no active contact — add one below, or the storefront keeps the button hidden.'
                : 'Off — the button is hidden in the shop. Flip the switch above (with at least one active contact) to go live.'}
          </p>

          {canManage && (
            <div className="flex justify-end">
              <Button onClick={save} disabled={saving || loading} className="bg-emerald-700 hover:bg-emerald-800 text-white">
                {saving ? 'Saving…' : 'Save support settings'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
