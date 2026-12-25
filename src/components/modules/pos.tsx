'use client';
// Repent Enterprise — POS terminal: fast checkout, split payments, receipts,
// parked sales, register management, offline cash sales.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { apiGet, apiPost, errorMessage } from '@/lib/api-client';
import { formatMoney, parseMoney, CURRENCY_SYMBOL } from '@/lib/money';
import { useApp } from '../app/store';
import { Money, MoneyInput, Loading, EmptyState, Badge2, GradientHeader, ConfirmDialog } from '../app/shared';
import { enqueueSale, newClientRef, onQueueChange, getQueue, cachePosBoot, loadPosBoot, cacheCheckoutReceipt } from '../app/offline';
import { printReceipt } from '@/lib/print-receipt';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import { kickCashDrawer, loadPrinterConfig, printReceiptRaw, usePrinterConfig } from '@/lib/peripherals/printer';
import { beepErr, beepOk, useBarcodeScanner } from '@/lib/peripherals/scanner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  Search, Plus, Minus, Trash2, CreditCard, Receipt, Pause, Play, X, Wallet,
  ArrowRightLeft, LogIn, LogOut, Printer, CloudOff, CheckCircle2, UserPlus, ShieldCheck, Store,
  Banknote, Smartphone, Landmark, RefreshCw, Ban, ExternalLink, Loader2, Radio, HandCoins, ShoppingCart,
  ChevronUp,
} from 'lucide-react';

type Boot = {
  org: { name: string; currencySymbol: string; taxInclusive: boolean; receiptFooter: string | null };
  products: {
    id: string; name: string; sku: string; barcode: string | null; brand: string | null; unit: string;
    retailPrice: number; imageUrl: string | null; categoryId: string | null; categoryName: string | null; taxRateBp: number;
    trackBatches: boolean; stock: number;
    variants: { id: string; sku: string; attributes: any; priceOverride: number | null }[];
  }[];
  categories: { id: string; name: string; parentId: string | null }[];
  paymentMethods: { id: string; name: string; type: string; requiresReference: boolean; allowOffline: boolean }[];
  registers: { id: string; name: string }[];
  activeRegisterSession: { id: string; registerId: string; registerName: string; openingFloat: number; openedAt: string } | null;
  loyalty: { enabled: boolean; earnPointsPerCedi: number; pointValueMinor: number; minRedeemPoints: number };
  promotions: { id: string; name: string; type: string; value: number; scope: string; categoryId: string | null; productId: string | null; minQty: number }[];
  categoryScope: string[] | null;
  // The shop this POS session operates (null = whole-branch POS).
  storefront: { id: string; name: string; code: string } | null;
};

type CartLine = {
  key: string; productId: string; variantId: string | null; name: string; sku: string;
  unitPrice: number; qty: number; discount: number; taxRateBp: number; stock: number; trackStock: boolean;
};

// Task 61 — an attached customer with their purchase-credit picture (admin
// limit, what they already owe, the agreed terms). available = limit − owed;
// a limit of 0 means no credit account: the till never invents credit.
type PosCustomer = {
  id: string; name: string; phone: string | null; loyaltyPoints: number;
  credit: { limit: number; termsDays: number; outstanding: number; available: number };
};

type ReceiptData = {
  id: string; code: string; createdAt: string; total: number; subtotal: number; discountTotal: number;
  taxTotal: number; changeDue: number; paidTotal: number; note: string | null; pointsEarned: number;
  lines: { id: string; productName: string; sku: string; qty: number; unitPrice: number; discount: number; lineTotal: number }[];
  payments: { id: string; method: string; amount: number; tendered: number | null; reference: string | null; status: string; gatewayPaymentId?: string | null }[];
  branch: { name: string; address: string | null; phone: string | null };
  storefront: { name: string; code: string } | null;
  user: { name: string };
  customer: { name: string } | null;
  invoice: { number: string; total: number; dueDate: string | null } | null; // Task 61 — the credit receivable on this sale
  org: { name: string; receiptFooter: string | null; taxInclusive: boolean };
};

// ---- Paystack online payments (server-verified before the sale completes) ----
type GatewayConfig = {
  configured: boolean;
  momoProviders: { code: string; label: string; prefixes: string[] }[];
};
type GatewayDialogState = {
  channel: 'mobile_money' | 'checkout';
  phase: 'collect' | 'waiting' | 'failed';
  saleId?: string; // set when resuming a prepared pending sale (tray / retry)
  saleCode?: string;
  total?: number;
  reference?: string;
  displayText?: string;
  momoProvider?: string;
  phone?: string;
  message?: string;
};
type PendingSaleRow = {
  saleId: string; code: string; total: number; createdAt: string; cashier: string;
  storefrontName: string | null; itemCount: number;
  latestAttempt: { reference: string; status: string; channel: string | null; momoProvider: string | null; phone: string | null; expiresAt: string; failureReason: string | null } | null;
  attempts: number;
};

function promoDiscountFor(promos: Boot['promotions'], p: Boot['products'][0], qty: number, unitPrice: number, subtreeMap?: Map<string, Set<string>>) {
  // CATEGORY promos match the category's whole SUBTREE (the set includes the
  // promo category itself, so exact matches pass too).
  const applicable = promos.filter((pr) =>
    (pr.scope === 'ALL' || (pr.scope === 'CATEGORY' && pr.categoryId && !!subtreeMap?.get(pr.categoryId)?.has(p.categoryId ?? '')) || (pr.scope === 'PRODUCT' && pr.productId === p.id)));
  let best = 0;
  for (const pr of applicable) {
    if (qty < (pr.minQty ?? 1)) continue;
    const d = pr.type === 'PERCENT' ? Math.round((unitPrice * qty * pr.value) / 10000) : pr.value * qty;
    if (d > best) best = Math.min(d, unitPrice * qty);
  }
  return best;
}

function taxPortion(amount: number, rateBp: number) {
  if (rateBp <= 0) return 0;
  return Math.round(amount - (amount * 10000) / (10000 + rateBp));
}

export default function POSModule() {
  const { user, branches, activeBranchId, activeStorefrontId, online, activeRegisterSession, setActiveRegisterSession, refreshSession } = useApp();
  const { toast } = useToast();
  const [boot, setBoot] = useState<Boot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Task 65 — set when the catalog below is an OFFLINE SNAPSHOT, not live data.
  const [offlineCatalogAt, setOfflineCatalogAt] = useState<string | null>(null);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const searchRef = useRef<HTMLInputElement>(null);

  const [customer, setCustomer] = useState<PosCustomer | null>(null);
  const [custQuery, setCustQuery] = useState('');
  const [custResults, setCustResults] = useState<any[]>([]);
  const [loyaltyRedeem, setLoyaltyRedeem] = useState(0);

  const [payOpen, setPayOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [receiptQueued, setReceiptQueued] = useState(false);
  // Task 67 — this receipt was completed OFFLINE: show the pending-sync note
  // and the provisional OFFLINE- code instead of the central-printing note.
  const [receiptOffline, setReceiptOffline] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [parkOpen, setParkOpen] = useState(false);
  const [parkedList, setParkedList] = useState<any[]>([]);
  const [parkRef, setParkRef] = useState('');
  const [regOpen, setRegOpen] = useState(false);
  const [queueCount, setQueueCount] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [resumeTarget, setResumeTarget] = useState<any | null>(null);
  // Task 69 — the full cart in a bottom sheet on tablet/phone: below lg the
  // cart panel is replaced by a sticky summary bar, so the cart is ALWAYS one
  // tap away instead of a scroll past every product (the owner's live report).
  const [cartSheetOpen, setCartSheetOpen] = useState(false);

  // ---- Paystack online payment state ----
  const [gatewayCfg, setGatewayCfg] = useState<GatewayConfig | null>(null);
  const [gateway, setGateway] = useState<GatewayDialogState | null>(null);
  const [gatewayBusy, setGatewayBusy] = useState(false);
  const [pendingTrayOpen, setPendingTrayOpen] = useState(false);
  const [pendingSales, setPendingSales] = useState<PendingSaleRow[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);

  const branchId = user?.branchId ?? activeBranchId;

  // ---- Paystack config probe (hides the gateway tiles when unconfigured) ----
  useEffect(() => {
    if (!online) { setGatewayCfg(null); return; }
    let cancelled = false;
    apiGet<GatewayConfig>('/api/payments/paystack/config')
      .then((cfg) => { if (!cancelled) setGatewayCfg(cfg); })
      .catch(() => { if (!cancelled) setGatewayCfg(null); });
    return () => { cancelled = true; };
  }, [online]);

  const loadBoot = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError(null);
    try {
      // Shop context: shop-bound cashiers are forced server-side; multi-shop
      // viewers (managers/super admins) send the shop selected in the header.
      const sfParam = activeStorefrontId ? `&storefrontId=${activeStorefrontId}` : '';
      const data = await apiGet<Boot>(`/api/pos/bootstrap?branchId=${branchId}${sfParam}`);
      setBoot(data);
      setOfflineCatalogAt(null);
      // Task 65 — snapshot the catalog for the moment the till loses the server.
      cachePosBoot(branchId, activeStorefrontId, data).catch(() => {});
      setActiveRegisterSession(data.activeRegisterSession
        ? { id: data.activeRegisterSession.id, registerId: data.activeRegisterSession.registerId, registerName: data.activeRegisterSession.registerName, branchId: branchId!, branchName: '', openingFloat: data.activeRegisterSession.openingFloat }
        : null);
    } catch (err) {
      // Task 65 — offline (or the server is unreachable): fall back to this
      // till's catalog snapshot so selling continues. Register sessions are
      // never trusted from the snapshot (stripped at cache time).
      const offline = typeof navigator !== 'undefined' && !navigator.onLine;
      const isNetwork = !(err as any)?.status; // ApiClientError always carries a numeric status
      if (offline || isNetwork) {
        const snap = await loadPosBoot<Boot>(branchId, activeStorefrontId);
        if (snap) {
          const { cachedAt, ...boot } = snap;
          setBoot(boot as Boot);
          setOfflineCatalogAt(cachedAt ?? '');
          setActiveRegisterSession(null);
        } else {
          setError(offline
            ? 'No internet connection — and this till has no catalog snapshot saved yet. Open the POS once while online so it can sell through outages.'
            : errorMessage(err));
        }
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [branchId, activeStorefrontId]);

  useEffect(() => { loadBoot(); }, [loadBoot]);
  useEffect(() => onQueueChange((q) => setQueueCount(q.filter((x) => x.state === 'PENDING_SYNC' || x.state === 'CONFLICT' || x.state === 'REJECTED').length)), []);
  useEffect(() => { getQueue().then((q) => setQueueCount(q.filter((x) => x.state !== 'SYNCHRONIZED').length)); }, []);

  // ---- Customer search ----
  useEffect(() => {
    if (custQuery.trim().length < 2) { setCustResults([]); return; }
    const t = setTimeout(async () => {
      try {
        const res = await apiGet<{ items: any[] }>(`/api/pos/customer-search?q=${encodeURIComponent(custQuery)}`);
        setCustResults(res.items);
      } catch { setCustResults([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [custQuery]);

  // ---- Cart helpers ----
  const addToCart = useCallback((product: Boot['products'][0], variantId?: string) => {
    const variant = variantId ? product.variants.find((v) => v.id === variantId) : null;
    const key = `${product.id}:${variantId ?? ''}`;
    setCart((c) => {
      const existing = c.find((l) => l.key === key);
      if (existing) {
        return c.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...c, {
        key, productId: product.id, variantId: variantId ?? null,
        name: variant ? `${product.name} (${Object.values(variant.attributes || {}).join('/') || variant.sku})` : product.name,
        sku: variant?.sku ?? product.sku,
        unitPrice: variant?.priceOverride ?? product.retailPrice,
        qty: 1, discount: 0, taxRateBp: product.taxRateBp, stock: product.stock, trackStock: true,
      }];
    });
  }, []);

  const setQty = (key: string, qty: number) =>
    setCart((c) => (qty <= 0 ? c.filter((l) => l.key !== key) : c.map((l) => (l.key === key ? { ...l, qty } : l))));
  const setDiscount = (key: string, discount: number) =>
    setCart((c) => c.map((l) => (l.key === key ? { ...l, discount: Math.max(0, Math.min(discount, l.unitPrice * l.qty)) } : l)));

  // ---- Barcode / QR scanner (Settings → Devices) ----
  // Fast keyboard bursts (a wedge scanner; gaps < 60 ms) anywhere on the POS
  // resolve to a product and land straight in the cart — works offline and on
  // every deployment because it is plain keyboard capture. Slow typing keeps
  // the normal search behaviour.
  const onScan = useCallback((code: string) => {
    if (!boot) return;
    const c = code.trim().toLowerCase();
    if (!c) return;
    const hits = boot.products.filter((p) => (p.barcode ?? '').toLowerCase() === c || p.sku.toLowerCase() === c);
    if (hits.length === 1) {
      addToCart(hits[0]);
      setSearch('');
      beepOk();
    } else if (hits.length > 1) {
      setSearch(code);
      beepErr();
      toast({ title: 'Multiple products match', description: `${hits.length} products share this code — pick the right one from the list.` });
    } else {
      setSearch('');
      beepErr();
      toast({ title: 'No product found', description: `No product matches code “${code}”. Check the product's barcode in Products.`, variant: 'destructive' });
    }
  }, [boot, addToCart, toast]);

  const scanEnabled = !!boot && !!activeRegisterSession && !payOpen && !receipt && !parkOpen && !regOpen && !confirmClear && !resumeTarget && !gateway && !pendingTrayOpen;
  useBarcodeScanner(onScan, scanEnabled);

  // ---- Search & filter ----
  // Category id -> its subtree (itself + all descendants). Chips match the
  // whole tree because products are filed under LEAF categories — strict id
  // equality would leave every department chip empty.
  const subtreeMap = useMemo(() => {
    const kids = new Map<string, string[]>();
    for (const c of boot?.categories ?? []) {
      if (!c.parentId) continue;
      const arr = kids.get(c.parentId) ?? [];
      arr.push(c.id);
      kids.set(c.parentId, arr);
    }
    const memo = new Map<string, Set<string>>();
    const build = (id: string): Set<string> => {
      const cached = memo.get(id);
      if (cached) return cached;
      const set = new Set<string>([id]);
      memo.set(id, set);
      for (const k of kids.get(id) ?? []) for (const x of build(k)) set.add(x);
      return set;
    };
    for (const c of boot?.categories ?? []) build(c.id);
    return memo;
  }, [boot]);

  const filteredProducts = useMemo(() => {
    if (!boot) return [];
    const q = search.trim().toLowerCase();
    const activeSubtree = activeCategory !== 'ALL' ? subtreeMap.get(activeCategory) : null;
    return boot.products.filter((p) => {
      if (activeSubtree && !activeSubtree.has(p.categoryId ?? '')) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.barcode ?? '').includes(q) || (p.brand ?? '').toLowerCase().includes(q);
    });
  }, [boot, search, activeCategory, subtreeMap]);

  // Drill-down rows below the root chips: for the active category, every level
  // of the tree from the selected root down — each row lists that level's
  // categories with the active branch highlighted, so cashiers can narrow a
  // department (e.g. Mother & Babycare -> Diapers) and jump across at any level.
  const drilldownRows = useMemo(() => {
    if (!boot || activeCategory === 'ALL') return [];
    const byId = new Map(boot.categories.map((c) => [c.id, c]));
    const path: string[] = [];
    let cur = byId.get(activeCategory);
    while (cur) {
      path.unshift(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    const rows: { id: string; name: string; active: boolean }[][] = [];
    for (let i = 0; i < path.length; i++) {
      const kids = boot.categories.filter((c) => c.parentId === path[i]);
      if (kids.length === 0) continue;
      const onPath = path[i + 1];
      rows.push(kids.map((k) => ({ id: k.id, name: k.name, active: k.id === onPath })));
    }
    return rows;
  }, [boot, activeCategory]);

  const onSearchEnter = () => {
    if (!boot) return;
    const q = search.trim().toLowerCase();
    if (!q) return;
    const exact = boot.products.find((p) => (p.barcode ?? '').toLowerCase() === q || p.sku.toLowerCase() === q);
    if (exact) {
      addToCart(exact);
      setSearch('');
    } else if (filteredProducts.length === 1) {
      addToCart(filteredProducts[0]);
      setSearch('');
    }
  };

  // ---- Totals (display; server recomputes authoritative values) ----
  const totals = useMemo(() => {
    if (!boot) return { subtotal: 0, discount: 0, tax: 0, total: 0 };
    let subtotal = 0, discount = 0, tax = 0;
    for (const l of cart) {
      const promo = boot ? promoDiscountFor(boot.promotions, boot.products.find((p) => p.id === l.productId)!, l.qty, l.unitPrice, subtreeMap) : 0;
      const gross = l.unitPrice * l.qty;
      const net = gross - l.discount - promo;
      subtotal += gross;
      discount += l.discount + promo;
      tax += boot?.org.taxInclusive ? taxPortion(net, l.taxRateBp) : Math.round((net * l.taxRateBp) / 10000);
    }
    const total = boot?.org.taxInclusive
      ? cart.reduce((s, l) => {
          const promo = promoDiscountFor(boot.promotions, boot.products.find((p) => p.id === l.productId)!, l.qty, l.unitPrice, subtreeMap);
          return s + (l.unitPrice * l.qty - l.discount - promo);
        }, 0)
      : cart.reduce((s, l) => {
          const promo = promoDiscountFor(boot.promotions, boot.products.find((p) => p.id === l.productId)!, l.qty, l.unitPrice, subtreeMap);
          const net = l.unitPrice * l.qty - l.discount - promo;
          return s + net + Math.round((net * l.taxRateBp) / 10000);
        }, 0);
    return { subtotal, discount, tax, total };
  }, [cart, boot]);

  const canDiscount = !!user && (user.isSuperAdmin || user.permissions.includes('sales.discount.apply'));

  // ======================= Paystack online payments =======================
  // The amount is always computed server-side from the prepared pending sale —
  // the browser never submits an amount for online collection.

  async function loadPendingSales(): Promise<PendingSaleRow[]> {
    try {
      const res = await apiGet<{ items: PendingSaleRow[] }>(`/api/payments/paystack/pending${branchId ? `?branchId=${branchId}` : ''}`);
      setPendingSales(res.items);
      return res.items;
    } catch { return []; }
  }

  function completeGatewaySale(sale: any, queuedForCentralPrinting?: boolean) {
    setReceipt(sale);
    setReceiptQueued(!!queuedForCentralPrinting);
    setCart([]); setCustomer(null); setLoyaltyRedeem(0);
    setPayOpen(false); setGateway(null); setPendingTrayOpen(false); setCartSheetOpen(false);
    // Task 69 — the receipt of a sale completed at THIS till is cached for
    // offline reprint immediately (server id + official code, true numbers).
    cacheCheckoutReceipt(sale).catch(() => {});
    // Peripheral auto-actions — same behaviour as a cash sale.
    const dev = loadPrinterConfig();
    if (dev.autoPrint && !queuedForCentralPrinting) {
      if (dev.method === 'browser') window.setTimeout(() => printReceipt(), 500);
      else void printReceiptRaw(sale, dev, boot?.org.currencySymbol).then((out) => { if (!out.ok) toast({ title: 'Receipt printer', description: out.message, variant: 'destructive' }); });
    } else if (queuedForCentralPrinting) {
      toast({ title: 'Receipt queued for central printing', description: 'The Receipt Print Center will print it in one batch.' });
    }
    loadBoot();
  }

  async function checkGatewayStatus(reference: string, source: 'poll' | 'redirect' = 'poll'): Promise<void> {
    try {
      const st = await apiGet<any>(`/api/payments/paystack/status/${encodeURIComponent(reference)}${source === 'redirect' ? '?source=redirect' : ''}`);
      if (st.status === 'successful' && st.sale) {
        completeGatewaySale(st.sale, !!st.queuedForCentralPrinting);
        toast({ title: 'Payment confirmed', description: `${st.saleCode ?? st.sale.code} — GH₵ ${(st.amount / 100).toFixed(2)} received and verified.` });
        return;
      }
      if (st.status === 'failed' || st.status === 'cancelled' || st.status === 'expired' || st.status === 'reversed') {
        setGateway((g) => (g ? { ...g, phase: 'failed', reference: st.reference, message: st.failureReason ?? `Payment ${st.status}.` } : g));
        return;
      }
      setGateway((g) => (g ? { ...g, displayText: st.displayText ?? g.displayText } : g));
    } catch (err) {
      // transient network error — keep waiting; the server keeps the attempt pending
    }
  }

  async function startGatewayPayment(channel: 'mobile_money' | 'checkout', opts?: { momoProvider?: string; phone?: string; saleId?: string; saleCode?: string; total?: number }) {
    if (!boot || !branchId) return;
    setGatewayBusy(true);
    // Task 73: the failed state is built AFTER the try/catch (flag pattern),
    // NOT inside the catch — the production minifier mis-scopes outer let
    // references written inside a catch block (the deployed chunk kept the
    // bare `saleId` identifier and threw ReferenceError), while the same
    // references in ordinary function scope minify correctly.
    let saleId = opts?.saleId;
    let saleCode = opts?.saleCode;
    let total = opts?.total;
    let failedMsg: string | null = null;
    try {
      if (!saleId) {
        const prepared = await apiPost<any>('/api/payments/paystack/prepare', {
          branchId,
          storefrontId: boot.storefront?.id ?? null,
          registerSessionId: boot.activeRegisterSession?.id ?? null,
          clientRef: newClientRef(),
          customerId: customer?.id ?? null,
          lines: cart.map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty, discount: l.discount || null })),
          orderDiscount: 0,
          loyaltyRedeemPoints: null,
        });
        saleId = prepared.saleId; saleCode = prepared.saleCode; total = prepared.total;
      }
      const init = await apiPost<any>('/api/payments/paystack/initialize', {
        saleId, channel,
        ...(channel === 'mobile_money' ? { momoProvider: opts?.momoProvider, phone: opts?.phone } : {}),
      });
      if (channel === 'checkout') {
        // Hosted checkout: remember the reference, then leave for Paystack's page.
        // The return handler (?payref=…) verifies server-side and shows the result.
        try { sessionStorage.setItem('psk_pending_return', JSON.stringify({ reference: init.reference, saleId, saleCode })); } catch { /* private mode */ }
        window.location.href = init.authorizationUrl;
        return;
      }
      setGateway((g) => ({
        ...(g ?? { channel, phase: 'waiting' }),
        channel, phase: 'waiting', saleId, saleCode, total,
        reference: init.reference, displayText: init.displayText,
        momoProvider: opts?.momoProvider, phone: opts?.phone,
      }));
    } catch (err) {
      failedMsg = errorMessage(err);
    } finally {
      setGatewayBusy(false);
    }
    if (failedMsg !== null) {
      // Task 73: when the provider rejects the attempt (e.g. Paystack refuses
      // a test-mode MoMo charge), the prepare has ALREADY created a pending
      // sale — carry its identity into the failed state so "Void this sale"
      // targets the real sale (before, the void POSTed with no reference and
      // no saleId and the API rightly answered 400 TARGET_REQUIRED) and
      // "Retry payment" reuses it instead of preparing a duplicate pending sale.
      setGateway((g) => ({
        ...(g ?? { channel }),
        phase: 'failed',
        message: failedMsg,
        ...(saleId ? { saleId } : {}),
        ...(saleCode ? { saleCode } : {}),
        ...(total != null ? { total } : {}),
      }));
    }
  }

  async function cancelGatewayPayment(reference: string, saleId?: string, voidSale?: boolean) {
    setGatewayBusy(true);
    try {
      await apiPost('/api/payments/paystack/cancel', { reference, ...(saleId ? { saleId } : {}), ...(voidSale ? { voidSale: true } : {}) });
      if (voidSale) {
        setGateway(null); setPendingTrayOpen(false);
        toast({ title: 'Online sale voided', description: 'The unpaid sale was cancelled — the cart stays open so you can take payment another way, or clear it.' });
        void loadPendingSales();
        loadBoot();
      } else {
        setGateway((g) => (g ? { ...g, phase: 'failed', message: 'Payment attempt cancelled — retry with a new request, or void the sale.' } : g));
        void loadPendingSales();
      }
    } catch (err) {
      toast({ title: 'Could not cancel', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setGatewayBusy(false);
    }
  }

  // Auto-poll while waiting for MoMo approval (server verifies on every check).
  useEffect(() => {
    if (!gateway || gateway.phase !== 'waiting' || !gateway.reference) return;
    void checkGatewayStatus(gateway.reference);
    const t = setInterval(() => { void checkGatewayStatus(gateway.reference!); }, 6000);
    return () => clearInterval(t);
  }, [gateway?.phase, gateway?.reference]);

  // Pending-tray poll: refresh count for the badge.
  useEffect(() => {
    if (!online || !gatewayCfg?.configured || !branchId) return;
    void loadPendingSales();
    const t = setInterval(() => { void loadPendingSales(); }, 30000);
    return () => clearInterval(t);
  }, [online, gatewayCfg?.configured, branchId]);

  // ---- Checkout ----
  async function submitSale(
    payments: { method: string; amount: number; tendered?: number | null; reference?: string | null }[],
    credit?: { approverEmail: string; approverPassword: string; note?: string | null } | null
  ) {
    if (!boot || !branchId) return;
    setSubmitting(true);
    // Task 67 — the exact moment this sale is completed at the till. Online it
    // reaches the server within milliseconds; offline it rides the queue and
    // the server records THIS time (guarded server-side) — receipts, sales
    // history and reports always show when the sale actually HAPPENED, never
    // the moment the sync drained the queue.
    const soldAt = new Date().toISOString();
    const payload = {
      branchId,
      storefrontId: boot.storefront?.id ?? null,
      registerSessionId: boot.activeRegisterSession?.id ?? null,
      clientRef: newClientRef(),
      customerId: customer?.id ?? null,
      lines: cart.map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty, discount: l.discount || null })),
      orderDiscount: 0,
      payments,
      loyaltyRedeemPoints: loyaltyRedeem || null,
      credit: credit ?? null,
      soldAt,
    };
    try {
      if (online) {
        const res = await apiPost<{ replayed: boolean; sale: any; queuedForCentralPrinting?: boolean; credit?: { invoiceNumber: string; amount: number; approverName: string | null } | null }>('/api/pos/checkout', payload);
        setReceipt(res.sale);
        setReceiptQueued(!!res.queuedForCentralPrinting);
        setReceiptOffline(false);
        // Task 69 — the receipt of a sale completed at THIS till is cached
        // for offline reprint immediately: an outage right after checkout
        // never costs the cashier the receipt they just handed over.
        cacheCheckoutReceipt(res.sale).catch(() => {});
        // Task 61 — the honest credit feedback at the till: which invoice was
        // raised, for how much, and who approved it (their own record).
        if (res.credit) {
          toast({
            title: 'Credit sale recorded',
            description: `Invoice ${res.credit.invoiceNumber} raised for ${formatMoney(res.credit.amount)}${res.credit.approverName ? ` — approved by ${res.credit.approverName}` : ''}. Track repayments in Purchase Credits.`,
          });
        }
        // Peripheral auto-actions (Settings → Devices): raw receipt print and
        // cash-drawer kick for USB/bridge printers; browser method prints the
        // on-screen receipt through the system dialog. Shops on CENTRAL receipt
        // printing never auto-print — their receipts wait in the Receipt Print
        // Center for the main shop's printer.
        const dev = loadPrinterConfig();
        if (dev.autoPrint && !res.queuedForCentralPrinting) {
          if (dev.method === 'browser') {
            window.setTimeout(() => printReceipt(), 500);
          } else {
            void printReceiptRaw(res.sale, dev, boot.org.currencySymbol).then((out) => {
              if (!out.ok) toast({ title: 'Receipt printer', description: out.message, variant: 'destructive' });
            });
          }
        } else if (res.queuedForCentralPrinting) {
          toast({
            title: 'Receipt queued for central printing',
            description: 'This shop has no receipt printer — the Receipt Print Center will print it in one batch with the other shops\u2019 receipts.',
          });
        }
        if (dev.method !== 'browser' && dev.openDrawerOnCash && payments.some((p) => p.method === 'CASH')) {
          void kickCashDrawer(dev).then((out) => {
            if (!out.ok) toast({ title: 'Cash drawer', description: out.message, variant: 'destructive' });
          });
        }
        // Optimistic local stock decrement
        setBoot((b) => b ? { ...b, products: b.products.map((p) => {
          const line = cart.find((l) => l.productId === p.id);
          return line ? { ...p, stock: p.stock - line.qty } : p;
        }) } : b);
      } else {
        // Task 67 — genuine offline checkout: the customer gets their receipt
        // NOW, printed with the true sale time. The receipt is built from the
        // same line math the server will recompute at sync (server-priced
        // totals, promo + manual discounts, tax), carries a temporary OFFLINE-
        // code, and is stored with the queue item so Sales History and Offline
        // & Sync can show/print it before and after sync.
        const loyaltyRedeemAmount = Math.min(loyaltyRedeem * (boot.loyalty.pointValueMinor ?? 5), totals.total);
        const receiptLines = cart.map((l, i) => {
          const product = boot.products.find((p) => p.id === l.productId);
          const promo = product ? promoDiscountFor(boot.promotions, product, l.qty, l.unitPrice, subtreeMap) : 0;
          const gross = l.unitPrice * l.qty;
          const net = gross - l.discount - promo;
          const tax = boot.org.taxInclusive ? taxPortion(net, l.taxRateBp) : Math.round((net * l.taxRateBp) / 10000);
          return {
            id: `l${i}`, productName: l.name, sku: l.sku, qty: l.qty, unitPrice: l.unitPrice,
            discount: l.discount + promo, lineTotal: boot.org.taxInclusive ? net : net + tax,
          };
        });
        const localReceipt: ReceiptData = {
          id: `offline:${payload.clientRef}`,
          code: `OFFLINE-${String(payload.clientRef).slice(0, 8).toUpperCase()}`,
          createdAt: soldAt,
          subtotal: totals.subtotal, discountTotal: totals.discount, taxTotal: totals.tax, total: totals.total,
          paidTotal: payments.reduce((s, p) => s + p.amount, 0) + (loyaltyRedeemAmount > 0 ? loyaltyRedeemAmount : 0),
          changeDue: Math.max(0, payments.reduce((s, p) => s + (p.tendered ? p.tendered - p.amount : 0), 0)),
          note: null, pointsEarned: 0,
          lines: receiptLines,
          payments: [
            ...payments.map((p, i) => ({ id: `p${i}`, method: p.method, amount: p.amount, tendered: p.tendered ?? null, reference: p.reference ?? null, status: 'CONFIRMED' })),
            ...(loyaltyRedeemAmount > 0 ? [{ id: 'pl', method: 'LOYALTY', amount: loyaltyRedeemAmount, tendered: null, reference: null, status: 'CONFIRMED' }] : []),
          ],
          branch: { name: branches.find((b) => b.id === branchId)?.name ?? '', address: null, phone: null },
          storefront: boot.storefront,
          user: { name: user?.name ?? '' },
          customer: customer ? { name: customer.name } : null,
          invoice: null,
          org: { name: boot.org.name, receiptFooter: boot.org.receiptFooter, taxInclusive: boot.org.taxInclusive },
        };
        await enqueueSale(payload, localReceipt);
        setReceipt(localReceipt);
        setReceiptQueued(false);
        setReceiptOffline(true);
        toast({ title: 'Sale queued offline', description: 'Receipt printed with the true sale time — it syncs automatically when the connection returns.' });
        // Peripheral auto-actions identical to online sales: printers and cash
        // drawers are LOCAL hardware — the customer leaves with paper in hand.
        const dev = loadPrinterConfig();
        if (dev.autoPrint) {
          if (dev.method === 'browser') {
            window.setTimeout(() => printReceipt(), 500);
          } else {
            void printReceiptRaw(localReceipt, dev, boot.org.currencySymbol).then((out) => {
              if (!out.ok) toast({ title: 'Receipt printer', description: out.message, variant: 'destructive' });
            });
          }
        }
        if (dev.method !== 'browser' && dev.openDrawerOnCash && payments.some((p) => p.method === 'CASH')) {
          void kickCashDrawer(dev).then((out) => {
            if (!out.ok) toast({ title: 'Cash drawer', description: out.message, variant: 'destructive' });
          });
        }
      }
      setCart([]);
      setCustomer(null);
      setLoyaltyRedeem(0);
      setPayOpen(false);
      setCartSheetOpen(false); // Task 69 — the mobile cart sheet never lingers over an empty cart
      loadBoot();
    } catch (err) {
      toast({ title: 'Checkout failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  }

  // ---- Parking ----
  // Resuming replaces the current cart — if the cashier is holding items, they
  // get an explicit confirmation first instead of a silent wipe.
  function askResumeParked(p: any) {
    if (cart.length > 0) setResumeTarget(p);
    else void resumeParked(p.id);
  }

  async function parkSale() {
    if (!boot || !branchId || cart.length === 0) return;
    try {
      await apiPost('/api/pos/park', {
        branchId, reference: parkRef || null, customerName: customer?.name ?? null,
        cart: cart.map((l) => ({ productId: l.productId, variantId: l.variantId, name: l.name, qty: l.qty, discount: l.discount })),
      });
      setCart([]); setCustomer(null); setParkRef(''); setParkOpen(false); setCartSheetOpen(false);
      toast({ title: 'Sale parked', description: 'Retrieve it any time from the parked sales list.' });
    } catch (err) {
      toast({ title: 'Could not park sale', description: errorMessage(err), variant: 'destructive' });
    }
  }

  async function loadParked() {
    try {
      const res = await apiGet<{ items: any[] }>(`/api/pos/park?branchId=${branchId}`);
      setParkedList(res.items);
    } catch { /* ignore */ }
  }

  async function resumeParked(id: string) {
    try {
      const res = await apiPost<{ cart: any[] }>(`/api/pos/park/${id}/action`, { action: 'resume' });
      const items = res.cart ?? [];
      const lines: CartLine[] = [];
      for (const item of items) {
        const p = boot?.products.find((x) => x.id === item.productId);
        if (!p) continue;
        lines.push({
          key: `${item.productId}:${item.variantId ?? ''}`, productId: item.productId, variantId: item.variantId ?? null,
          name: item.name ?? p.name, sku: p.sku, unitPrice: p.retailPrice, qty: item.qty,
          discount: item.discount ?? 0, taxRateBp: p.taxRateBp, stock: p.stock, trackStock: true,
        });
      }
      setCart(lines);
      setParkOpen(false);
      // Task 69 — the resumed sale lands straight in the cart sheet on
      // tablet/phone so the cashier sees it without hunting for the panel.
      setCartSheetOpen(true);
      searchRef.current?.focus();
    } catch (err) {
      toast({ title: 'Could not resume', description: errorMessage(err), variant: 'destructive' });
    }
  }

  // Task 65 — set when the cashier is offline and chose to sell WITHOUT a
  // register session (register sessions are server state and cannot be opened
  // offline); queued cash sales then carry a null register session.
  const [offlineSellingNoRegister, setOfflineSellingNoRegister] = useState(false);

  // ---- Render ----
  if (loading) return <Loading rows={10} />;
  if (error) return <EmptyState title="POS unavailable" description={error} action={<Button onClick={loadBoot}>Retry</Button>} />;
  if (!boot) return null;

  if (!activeRegisterSession && !(offlineSellingNoRegister && !online)) {
    return <>
      <RegisterGate
        registers={boot.registers}
        shopName={boot.storefront?.name ?? null}
        onOpened={async () => { await refreshSession(); await loadBoot(); }}
        onSellOffline={!online ? () => setOfflineSellingNoRegister(true) : undefined}
      />
      {/* Task 67 — completing an offline sale reloads the boot snapshot, whose
          register sessions are honestly absent, so the gate reappears — but the
          receipt of the sale that JUST completed must still reach the cashier
          (print / hand over). It floats above the gate until dismissed. */}
      {receipt && <ReceiptDialog sale={receipt} queued={receiptQueued} offlinePending={receiptOffline} currencySymbol={boot.org.currencySymbol} onClose={() => { setReceipt(null); setReceiptOffline(false); }} />}
    </>;
  }

  const cartItemCount = cart.reduce((s, l) => s + l.qty, 0);

  // Task 69 — ONE cart body serves both its homes: the desktop side panel
  // (lg+) and the tablet/phone bottom sheet opened from the sticky summary
  // bar. Below lg the old inline panel is gone entirely — it sat UNDER every
  // product, so phone and tablet cashiers had to scroll the whole catalog
  // just to reach their cart (the owner's live report). The sheet variant
  // pads its header right so the sheet's built-in close never covers the
  // badges.
  const renderCartPanel = (inSheet: boolean) => (
    <>
      <div className="p-3 border-b flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-sm truncate flex items-center gap-1.5">
            {activeRegisterSession?.registerName ?? 'No register session (offline)'}
            {boot.storefront && (
              <span className="inline-flex items-center gap-1 rounded-full bg-navy-100 dark:bg-navy-500/30 text-navy-800 dark:text-navy-100 px-2 py-0.5 text-[10px] font-semibold" title={`Selling for ${boot.storefront.name}`}>
                <Store className="h-3 w-3" aria-hidden />{boot.storefront.name}
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground truncate">Cashier: {user?.name}</p>
        </div>
        <div className={`flex items-center gap-1.5 shrink-0${inSheet ? ' pr-9' : ''}`}>
          {!online && <Badge2 tone="amber"><CloudOff className="h-3 w-3 mr-1 inline" />Offline</Badge2>}
          {queueCount > 0 && <Badge2 tone="sky">{queueCount} queued</Badge2>}
        </div>
      </div>
      {boot.categoryScope && (
        <div className="px-3 py-1.5 border-b bg-gold-500/10" title={`Your account is limited to: ${boot.categoryScope.join(', ')}`}>
          <p className="text-[11px] leading-snug text-gold-800 dark:text-gold-300">
            <ShieldCheck className="h-3 w-3 inline mr-1 -mt-0.5" />
            Category access: <span className="font-semibold">{boot.categoryScope.join(', ')}</span>
          </p>
        </div>
      )}
      {offlineCatalogAt !== null && (
        <div className="px-3 py-1.5 border-b bg-amber-50 dark:bg-amber-500/10" role="status">
          <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-300">
            <CloudOff className="h-3 w-3 inline mr-1 -mt-0.5" aria-hidden />
            Offline catalog{offlineCatalogAt ? ` — snapshot from ${new Date(offlineCatalogAt).toLocaleString()}` : ''}. Cash sales queue and sync when the internet returns; stock levels may be behind.
          </p>
        </div>
      )}
      {offlineSellingNoRegister && !activeRegisterSession && (
        <div className="px-3 py-1.5 border-b bg-amber-50 dark:bg-amber-500/10" role="status">
          <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-300">
            <CloudOff className="h-3 w-3 inline mr-1 -mt-0.5" aria-hidden />
            Selling without a register session (offline) — cash sales record against your name and cannot be attached to a register cash-up.
          </p>
        </div>
      )}

      {/* Customer */}
      <div className="p-3 border-b">
        {customer ? (
          <div className="flex items-center justify-between text-sm">
            <div>
              <p className="font-medium">{customer.name}</p>
              <p className="text-xs text-muted-foreground">
                {customer.phone ?? 'No phone'}
                {boot.loyalty.enabled && customer.loyaltyPoints > 0 && <> · {customer.loyaltyPoints} pts</>}
                {customer.credit.limit > 0 && (
                  <> · <span className="font-medium text-amber-700">Credit: {formatMoney(customer.credit.available)} available</span></>
                )}
              </p>
            </div>
            <Button variant="ghost" size="icon" onClick={() => { setCustomer(null); setLoyaltyRedeem(0); }} aria-label="Remove customer">
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="relative">
            <UserPlus className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8" placeholder="Attach customer (name / phone)…" value={custQuery}
              onChange={(e) => setCustQuery(e.target.value)} aria-label="Attach customer"
            />
            {custResults.length > 0 && (
              <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-lg max-h-48 overflow-y-auto">
                {custResults.map((c) => (
                  <button key={c.id} className="w-full text-left px-3 py-2 text-sm hover:bg-muted"
                    onClick={() => { setCustomer(c); setCustQuery(''); setCustResults([]); }}>
                    <span className="font-medium">{c.name}</span>
                    <span className="text-muted-foreground text-xs"> {c.phone ?? ''} {c.loyaltyPoints ? `· ${c.loyaltyPoints} pts` : ''}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Lines */}
      <div className="flex-1 overflow-y-auto min-h-[120px] max-h-[40vh] lg:max-h-none lg:min-h-0" style={{ scrollbarWidth: 'thin' }}>
        {cart.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm text-muted-foreground p-6 text-center">
            Cart is empty. Scan a barcode or tap a product to begin.
          </div>
        ) : (
          <ul className="divide-y">
            {cart.map((l) => {
              const promo = promoDiscountFor(boot.promotions, boot.products.find((p) => p.id === l.productId)!, l.qty, l.unitPrice, subtreeMap);
              const over = l.stock < l.qty;
              return (
                <li key={l.key} className="p-2.5">
                  <div className="flex justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{l.name}</p>
                      <p className="text-xs text-muted-foreground">{formatMoney(l.unitPrice)} × {l.qty}
                        {promo > 0 && <span className="text-emerald-700"> · promo −{formatMoney(promo)}</span>}
                        {over && <span className="text-amber-600 font-medium"> · exceeds local stock ({l.stock})</span>}
                      </p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums whitespace-nowrap">
                      {formatMoney(l.unitPrice * l.qty - l.discount - promo)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1.5">
                    <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setQty(l.key, l.qty - 1)} aria-label="Decrease quantity"><Minus className="h-3 w-3" /></Button>
                    <Input
                      className="h-7 w-14 text-center" value={l.qty}
                      onChange={(e) => setQty(l.key, Math.max(0, parseInt(e.target.value || '0', 10)))}
                      aria-label={`Quantity for ${l.name}`}
                    />
                    <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => setQty(l.key, l.qty + 1)} aria-label="Increase quantity"><Plus className="h-3 w-3" /></Button>
                    <div className="flex-1" />
                    {canDiscount && (
                      <Input
                        className="h-7 w-20 text-right text-xs" placeholder="Discount"
                        value={l.discount ? (l.discount / 100).toString() : ''}
                        onChange={(e) => setDiscount(l.key, parseMoney(e.target.value))}
                        aria-label={`Discount for ${l.name}`}
                      />
                    )}
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-rose-600" onClick={() => setQty(l.key, 0)} aria-label="Remove line"><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Totals + actions */}
      <div className="border-t p-3 space-y-2">
        <div className="text-sm space-y-1">
          <div className="flex justify-between text-muted-foreground"><span>Subtotal</span><span><Money minor={totals.subtotal} /></span></div>
          {totals.discount > 0 && <div className="flex justify-between text-emerald-700"><span>Discounts</span><span>−<Money minor={totals.discount} /></span></div>}
          {totals.tax > 0 && <div className="flex justify-between text-muted-foreground"><span>{boot.org.taxInclusive ? 'Tax (included)' : 'Tax'}</span><span><Money minor={totals.tax} /></span></div>}
          <div className="flex justify-between font-semibold text-base pt-1 border-t"><span>Total</span><span><Money minor={totals.total} /></span></div>
        </div>
        {boot.loyalty.enabled && customer && customer.loyaltyPoints >= boot.loyalty.minRedeemPoints && (
          <div className="flex items-center gap-2 text-sm">
            <Label className="text-xs whitespace-nowrap">Redeem pts</Label>
            <Input
              type="number" min={0} max={customer.loyaltyPoints} value={loyaltyRedeem || ''}
              onChange={(e) => setLoyaltyRedeem(Math.min(customer.loyaltyPoints, Math.max(0, parseInt(e.target.value || '0', 10))))}
              className="h-8" aria-label="Loyalty points to redeem"
            />
            <span className="text-xs text-muted-foreground whitespace-nowrap">= {formatMoney(loyaltyRedeem * boot.loyalty.pointValueMinor)}</span>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <Button variant="outline" onClick={() => { setParkOpen(true); loadParked(); }} disabled={cart.length === 0}>Park</Button>
          <Button variant="outline" className="text-rose-700 hover:text-rose-800 hover:bg-rose-50" onClick={() => setConfirmClear(true)} disabled={cart.length === 0}>Clear</Button>
          <Button
            className="bg-emerald-600 hover:bg-emerald-700"
            disabled={cart.length === 0 || submitting}
            onClick={() => setPayOpen(true)}
          >
            <CreditCard className="h-4 w-4 mr-1" /> Pay
          </Button>
        </div>
        {gatewayCfg?.configured && online && (
          <Button
            variant="outline" size="sm" className="w-full text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
            onClick={() => { setPendingTrayOpen(true); setPendingLoading(true); void loadPendingSales().finally(() => setPendingLoading(false)); }}
          >
            <Radio className="h-3.5 w-3.5 mr-1.5" aria-hidden />
            Online payments pending
            {pendingSales.length > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">{pendingSales.length}</span>
            )}
          </Button>
        )}
        {activeRegisterSession && (
          <Button
            variant="ghost" size="sm" className="w-full text-muted-foreground"
            onClick={() => setRegOpen(true)}
          >
            Register: cash movement / close
          </Button>
        )}
      </div>
    </>
  );

  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:h-full">
      {/* Left: catalog */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        <div className="flex gap-2 items-center">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchRef} autoFocus value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onSearchEnter(); }}
              placeholder="Scan barcode or search product / SKU…"
              className="pl-8 h-10 bg-background"
              aria-label="Product search"
            />
          </div>
          <Button variant="outline" size="icon" className="h-10 w-10" title="Parked sales" onClick={() => { setParkOpen(true); loadParked(); }}>
            <Pause className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: 'thin' }}>
          <button
            onClick={() => setActiveCategory('ALL')}
            className={`px-3 py-1.5 text-xs rounded-full border whitespace-nowrap ${activeCategory === 'ALL' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-card'}`}
          >
            All
          </button>
          {boot.categories.filter((c) => !c.parentId).map((cat) => {
            const isActive = activeCategory === cat.id;
            const isAncestor = !isActive && activeCategory !== 'ALL' && (subtreeMap.get(cat.id)?.has(activeCategory) ?? false);
            return (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`px-3 py-1.5 text-xs rounded-full border whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : isAncestor
                      ? 'border-emerald-400 text-emerald-700 bg-emerald-50 dark:border-emerald-600 dark:text-emerald-300 dark:bg-emerald-950/40'
                      : 'bg-card'
                }`}
              >
                {cat.name}
              </button>
            );
          })}
        </div>
        {drilldownRows.map((row, ri) => (
          <div key={ri} className="flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: 'thin' }}>
            {row.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`px-2.5 py-1 text-[11px] rounded-full border whitespace-nowrap transition-colors ${
                  cat.active
                    ? 'bg-navy-800 text-white border-navy-800'
                    : 'bg-muted/50 text-muted-foreground hover:bg-muted'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        ))}

        <div className="flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2 pr-1 content-start" style={{ scrollbarWidth: 'thin' }}>
          {filteredProducts.map((p) => {
            const inCart = cart.filter((l) => l.productId === p.id).reduce((s, l) => s + l.qty, 0);
            const low = p.stock - inCart <= 0;
            return (
              <button
                key={p.id}
                onClick={() => addToCart(p)}
                disabled={p.stock - inCart <= 0}
                className={`text-left p-3 rounded-lg border bg-card hover:border-emerald-400 hover:shadow-sm transition-all disabled:opacity-50 disabled:hover:border-default ${
                  low ? 'border-amber-300' : ''
                }`}
              >
                {p.imageUrl ? (
                  <img src={p.imageUrl} alt="" aria-hidden className="h-16 w-16 mx-auto mb-1.5 rounded-md border bg-muted/40 object-contain" loading="lazy" />
                ) : null}
                <p className="text-sm font-medium leading-tight line-clamp-2">{p.name}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">{p.sku}</p>
                <div className="flex items-center justify-between mt-1.5">
                  <span className="text-sm font-semibold text-emerald-700">{formatMoney(p.retailPrice)}</span>
                  <span className={`text-[11px] ${low ? 'text-amber-600 font-medium' : 'text-muted-foreground'}`}>{Math.max(0, p.stock - inCart)} left</span>
                </div>
              </button>
            );
          })}
          {filteredProducts.length === 0 && (
            <div className="col-span-full py-10 text-center text-sm text-muted-foreground">No products match your search.</div>
          )}
        </div>
      </div>

      {/* Right: cart — the classic fixed side panel, desktop (lg+) only.
          Task 69: tablet and phone get the sticky summary bar + bottom sheet
          below instead. The panel used to sit UNDER every product on small
          screens, so cashiers had to scroll the whole catalog to reach it
          (the owner's live report). */}
      <div className="hidden lg:flex w-96 shrink-0 flex-col rounded-xl border bg-card h-full min-h-0">
        {renderCartPanel(false)}
      </div>

      {/* Task 69 — tablet/phone sticky cart bar: while the cashier browses
          the catalog the cart summary stays pinned within reach at the bottom
          of the screen. One tap opens the full cart (sheet below); Pay jumps
          straight to payment. Hidden on desktop (the side panel is there).
          Task 70 — the bar is now an unmistakable "action dock": the old
          bg-card/95 + backdrop-blur skin was pixel-identical to the product
          cards sliding underneath it (same card surface, same border, same
          emerald accents), so on the shop floor it melted into the grid.
          A solid deep-emerald gradient surface — used nowhere else on this
          screen — plus a light ring and heavy drop shadow separate it from
          every card in both themes, and the Pay CTA flips to white-on-emerald
          for maximum contrast. */}
      {cart.length > 0 && (
        <div
          className="lg:hidden sticky bottom-0 z-30"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          <div className="flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-700 via-emerald-800 to-emerald-900 p-2.5 pl-3 shadow-xl shadow-emerald-950/50 ring-1 ring-emerald-300/60">
            <button
              type="button"
              onClick={() => setCartSheetOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-white/10 active:bg-white/15"
              aria-label={`Open cart — ${cartItemCount} item${cartItemCount === 1 ? '' : 's'}, total ${formatMoney(totals.total)}`}
            >
              <span className="relative shrink-0">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30">
                  <ShoppingCart className="h-5 w-5 text-white" aria-hidden />
                </span>
                <span
                  key={cartItemCount}
                  className="animate-in zoom-in duration-200 absolute -right-1.5 -top-1.5 min-w-[1.25rem] rounded-full bg-white px-1 text-[10px] font-bold leading-4 text-emerald-800 shadow"
                >
                  {cartItemCount}
                </span>
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1 truncate text-[11px] font-medium uppercase tracking-wide leading-tight text-emerald-100/80">
                  {cartItemCount} item{cartItemCount === 1 ? '' : 's'} · tap to open
                  <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden />
                </span>
                <span className="block text-base font-extrabold leading-tight text-white tabular-nums"><Money minor={totals.total} /></span>
              </span>
            </button>
            {!online && (
              <span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-400 px-2 py-1 text-[10px] font-bold text-amber-950">
                <CloudOff className="h-3 w-3" aria-hidden />Offline
              </span>
            )}
            {queueCount > 0 && (
              <span className="shrink-0 rounded-full bg-white/15 px-2 py-1 text-[10px] font-bold text-white ring-1 ring-white/25">
                {queueCount} queued
              </span>
            )}
            <Button
              className="shrink-0 rounded-xl bg-white text-emerald-800 shadow-md hover:bg-emerald-50 hover:text-emerald-900 active:scale-[0.98]"
              disabled={submitting}
              onClick={() => setPayOpen(true)}
            >
              <CreditCard className="h-4 w-4 mr-1" /> Pay
            </Button>
          </div>
        </div>
      )}

      {/* Task 69 — the same cart panel, in a bottom sheet on tablet/phone.
          One body (renderCartPanel) serves the desktop panel and this sheet,
          so both are always identical: header + status banners, customer,
          lines, totals, Park/Clear/Pay. */}
      <Sheet open={cartSheetOpen} onOpenChange={setCartSheetOpen}>
        <SheetContent
          side="bottom"
          className="lg:hidden flex h-auto max-h-[88dvh] flex-col gap-0 overflow-y-auto rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)]"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Cart</SheetTitle>
            <SheetDescription className="sr-only">
              {cartItemCount} item{cartItemCount === 1 ? '' : 's'} — review lines, totals and take payment.
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col bg-card">
            {renderCartPanel(true)}
          </div>
        </SheetContent>
      </Sheet>

      {/* Payment dialog (remounts fresh each time it opens) */}
      {payOpen && (
        <PaymentDialog
          open
          onOpenChange={setPayOpen} total={totals.total}
          itemCount={cart.reduce((s, l) => s + l.qty, 0)}
          subtotal={totals.subtotal} discount={totals.discount}
          methods={boot.paymentMethods} loyaltyRedeemAmount={loyaltyRedeem * boot.loyalty.pointValueMinor}
          submitting={submitting} online={online} customer={customer}
          gatewayConfigured={!!gatewayCfg?.configured}
          onGatewayPick={(channel) => { setPayOpen(false); setGateway({ channel, phase: 'collect' }); }}
          onSubmit={submitSale}
        />
      )}

      {/* Paystack online payment dialog (MoMo push / hosted checkout) */}
      {gateway && (
        <GatewayPayDialog
          state={gateway}
          busy={gatewayBusy}
          providers={gatewayCfg?.momoProviders ?? []}
          cartTotal={totals.total}
          onStart={(channel, provider, phone, saleId) => { void startGatewayPayment(channel, { momoProvider: provider, phone, saleId: gateway.saleId }); }}
          onCheckNow={() => gateway.reference && void checkGatewayStatus(gateway.reference)}
          onCancel={() => gateway.reference && void cancelGatewayPayment(gateway.reference)}
          onRetry={() => setGateway((g) => (g ? { ...g, phase: 'collect', reference: undefined, displayText: undefined } : g))}
          onVoid={() => void cancelGatewayPayment(gateway.reference ?? '', gateway.saleId, true)}
          onClose={() => setGateway(null)}
        />
      )}

      {/* Pending online payments tray */}
      <PendingTrayDialog
        open={pendingTrayOpen}
        onOpenChange={(o) => { setPendingTrayOpen(o); if (o) void loadPendingSales(); }}
        items={pendingSales}
        loading={pendingLoading}
        busy={gatewayBusy}
        onCheck={async (row) => { setGatewayBusy(true); try { await checkGatewayStatus(row.latestAttempt?.reference ?? ''); } finally { setGatewayBusy(false); void loadPendingSales(); } }}
        onRetry={(row) => { setPendingTrayOpen(false); setGateway({ channel: 'mobile_money', phase: 'collect', saleId: row.saleId, saleCode: row.code, total: row.total }); }}
        onRetryCheckout={(row) => { setPendingTrayOpen(false); setGateway({ channel: 'checkout', phase: 'collect', saleId: row.saleId, saleCode: row.code, total: row.total }); }}
        onVoid={async (row) => { await cancelGatewayPayment(row.latestAttempt?.reference ?? '', row.saleId, true); }}
      />

      {/* Receipt dialog */}
      {receipt && <ReceiptDialog sale={receipt} queued={receiptQueued} offlinePending={receiptOffline} currencySymbol={boot.org.currencySymbol} onClose={() => { setReceipt(null); setReceiptOffline(false); }} />}

      {/* Park dialog */}
      <Dialog open={parkOpen} onOpenChange={setParkOpen}>
        <DialogContent className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
          <GradientHeader title="Parked sales" description="Park the current cart or resume a parked transaction." icon={<Pause className="h-5 w-5" />} />
          <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4" style={{ scrollbarWidth: 'thin' }}>
            {cart.length > 0 && (
              <div className="space-y-2 border-b pb-3 mb-3">
                <Label htmlFor="park-ref">Reference (optional)</Label>
                <Input id="park-ref" value={parkRef} onChange={(e) => setParkRef(e.target.value)} placeholder="e.g. customer name" />
                <Button className="w-full" onClick={parkSale}><Pause className="h-4 w-4 mr-2" />Park current sale</Button>
              </div>
            )}
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {parkedList.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">No parked sales.</p>
              ) : parkedList.map((p) => (
                <div key={p.id} className="flex items-center justify-between border rounded-lg p-2.5">
                  <div>
                    <p className="text-sm font-medium">{p.reference || p.customerName || 'Parked sale'}</p>
                    <p className="text-xs text-muted-foreground">{new Date(p.createdAt).toLocaleString()} · {p.cart?.length ?? 0} items</p>
                  </div>
                  <Button size="sm" onClick={() => askResumeParked(p)}><Play className="h-3.5 w-3.5 mr-1" />Resume</Button>
                </div>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Register management dialog — only meaningful with a live session
          (offline no-register selling has none). */}
      {activeRegisterSession && (
        <RegisterDialog
          open={regOpen} onOpenChange={setRegOpen}
          sessionId={activeRegisterSession.id}
          onClosed={async () => { await refreshSession(); await loadBoot(); setRegOpen(false); }}
        />
      )}

      {/* Clear-cart confirmation */}
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear the cart?"
        description={`All ${cart.length} line${cart.length === 1 ? '' : 's'} (${formatMoney(totals.subtotal)}) will be removed. This cannot be undone — park the sale instead if you want to keep it.`}
        confirmLabel="Clear cart"
        destructive
        onConfirm={() => { setCart([]); setCartSheetOpen(false); toast({ title: 'Cart cleared' }); }}
      />

      {/* Resume-over-current-cart confirmation */}
      <ConfirmDialog
        open={!!resumeTarget}
        onOpenChange={(o) => { if (!o) setResumeTarget(null); }}
        title="Replace the current cart?"
        description={`Resuming "${resumeTarget?.reference || resumeTarget?.customerName || 'parked sale'}" will discard the ${cart.length} line${cart.length === 1 ? '' : 's'} currently in your cart. Park or complete the current sale first if you want to keep it.`}
        confirmLabel="Discard & resume"
        destructive
        onConfirm={() => resumeTarget ? resumeParked(resumeTarget.id).then(() => setResumeTarget(null)) : undefined}
      />
    </div>
  );
}

// ======================= Register gate =======================
function RegisterGate({ registers, shopName, onOpened, onSellOffline }: {
  registers: { id: string; name: string }[]; shopName: string | null;
  onOpened: () => Promise<void>;
  /** Task 65 — present only while offline: lets the cashier sell through the
   *  outage with queued cash sales and NO register session (register sessions
   * are server state). Honest explanation included. */
  onSellOffline?: () => void;
}) {
  const { toast } = useToast();
  const [registerId, setRegisterId] = useState(registers[0]?.id ?? '');
  const [float, setFloat] = useState(0);
  const [busy, setBusy] = useState(false);

  if (registers.length === 0) {
    return <EmptyState title={`No register for ${shopName ?? 'this branch'}`} description={`A manager first needs to add a till (register) for ${shopName ?? 'this branch'} in Storefronts & Shops before selling can begin.`} />;
  }

  // Task 65 — the offline branch: opening a register needs the server, but
  // selling must not stop. Queued cash sales carry no register session and
  // are recorded against the cashier's name; the day's cash-up happens when
  // the connection returns.
  if (onSellOffline) {
    return (
      <div className="max-w-md mx-auto mt-10 space-y-4">
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 border-b border-gold-500/60 px-6 py-4 flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-gold-500 flex items-center justify-center shrink-0">
              <LogIn className="h-5 w-5 text-navy-950" />
            </div>
            <div>
              <h2 className="font-semibold text-white">Open your register</h2>
              <p className="text-sm text-white/75">Count your opening float and open the register to begin selling.</p>
            </div>
          </div>
          <CardContent className="p-6 space-y-4">
            <div className="space-y-1.5">
              <Label>Register</Label>
              <Select value={registerId} onValueChange={setRegisterId}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {registers.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Opening float (cash in drawer)</Label>
              <MoneyInput value={float} onChange={setFloat} />
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900" role="status">
              <p className="font-medium flex items-center gap-1.5"><CloudOff className="h-3.5 w-3.5" /> You are offline</p>
              <p className="mt-1">
                Opening a register needs the server. You can keep selling now — cash sales queue and sync when the
                internet returns — and open the register (for the day&apos;s cash-up) once the connection is back.
              </p>
            </div>
            <div className="grid gap-2">
              <Button className="w-full bg-emerald-600 hover:bg-emerald-700" disabled={busy || !registerId} onClick={open}>
                {busy ? 'Opening…' : 'Open register'}
              </Button>
              <Button variant="outline" className="w-full" onClick={() => onSellOffline()}>
                <CloudOff className="mr-1.5 h-4 w-4" /> Sell offline without a register session
              </Button>
            </div>
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground text-center">
          Offline sales are recorded against your name and cannot be attached to a register cash-up — the honest trade-off of selling through an outage.
        </p>
      </div>
    );
  }

  async function open() {
    setBusy(true);
    try {
      await apiPost('/api/registers/open', { registerId, openingFloat: float });
      await onOpened();
      toast({ title: 'Register opened', description: `Opening float ${formatMoney(float)}.` });
    } catch (err) {
      toast({ title: 'Could not open register', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-md mx-auto mt-10 overflow-hidden">
      <div className="bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 border-b border-gold-500/60 px-6 py-4 flex items-center gap-3">
        <div className="h-10 w-10 rounded-lg bg-gold-500 flex items-center justify-center shrink-0">
          <LogIn className="h-5 w-5 text-navy-950" />
        </div>
        <div>
          <h2 className="font-semibold text-white">Open your register</h2>
          <p className="text-sm text-white/75">Count your opening float and open the register to begin selling.</p>
        </div>
      </div>
      <CardContent className="p-6 space-y-4">
        <div className="space-y-1.5">
          <Label>Register</Label>
          <Select value={registerId} onValueChange={setRegisterId}>
            <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              {registers.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Opening float (cash in drawer)</Label>
          <MoneyInput value={float} onChange={setFloat} />
        </div>
        <Button className="w-full bg-emerald-600 hover:bg-emerald-700" disabled={busy || !registerId} onClick={open}>
          {busy ? 'Opening…' : 'Open register'}
        </Button>
      </CardContent>
    </Card>
  );
}

// ======================= Payment dialog =======================
function PaymentDialog({
  open, onOpenChange, total, itemCount, subtotal, discount, methods, loyaltyRedeemAmount, onSubmit, submitting, online,
  gatewayConfigured, onGatewayPick, customer,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; total: number; itemCount: number; subtotal: number; discount: number;
  methods: Boot['paymentMethods']; loyaltyRedeemAmount: number;
  onSubmit: (
    payments: { method: string; amount: number; tendered?: number | null; reference?: string | null }[],
    credit?: { approverEmail: string; approverPassword: string; note?: string | null } | null
  ) => Promise<void>; submitting: boolean; online: boolean;
  gatewayConfigured: boolean; onGatewayPick: (channel: 'mobile_money' | 'checkout') => void;
  customer: PosCustomer | null;
}) {
  const [rows, setRows] = useState<{ method: string; amount: number; tendered?: number; reference?: string }[]>(() => {
    const remaining = Math.max(0, total - loyaltyRedeemAmount);
    return remaining > 0 ? [{ method: 'CASH', amount: remaining }] : [];
  });
  const [activeIdx, setActiveIdx] = useState(0);
  // Task 61 — purchase credit: the admin who approves THIS credit sale enters
  // their own credentials at the till (server re-verifies them on the sale).
  const [approverEmail, setApproverEmail] = useState('');
  const [approverPassword, setApproverPassword] = useState('');
  const [creditNote, setCreditNote] = useState('');
  const { toast } = useToast();

  // Canonical tile order (Cash, Mobile Money, Card, Bank) like the reference POS;
  // any custom methods keep their configured order after the core four.
  const CANONICAL: Record<string, number> = { CASH: 0, MOMO: 1, CARD: 2, BANK: 3 };
  const available = methods
    .filter((m) => online || m.allowOffline)
    .sort((a, b) => (CANONICAL[a.type] ?? 99) - (CANONICAL[b.type] ?? 99));
  const paid = rows.reduce((s, r) => s + r.amount, 0) + loyaltyRedeemAmount;
  const remaining = total - paid;
  const active = rows[activeIdx];
  const creditRow = rows.find((r) => r.method === 'CREDIT');
  const creditAmount = rows.filter((r) => r.method === 'CREDIT').reduce((s, r) => s + r.amount, 0);
  const cashTendered = rows.filter((r) => r.method === 'CASH').reduce((s, r) => s + (r.tendered ?? r.amount), 0);
  const nonCashPaid = rows.filter((r) => r.method !== 'CASH').reduce((s, r) => s + r.amount, 0) + loyaltyRedeemAmount;
  const changeDue = Math.max(0, cashTendered - (total - nonCashPaid));
  // What the active row still owes: total minus loyalty minus everything already allocated elsewhere.
  const dueForActive = active
    ? Math.max(0, total - loyaltyRedeemAmount - rows.filter((_, i) => i !== activeIdx).reduce((s, r) => s + r.amount, 0))
    : 0;
  const activeMeta = active ? methods.find((m) => m.type === active.method) : undefined;

  const setRow = (i: number, patch: any) => setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  function methodIcon(type: string) {
    switch (type) {
      case 'CASH': return <Banknote className="h-5 w-5" />;
      case 'MOMO': return <Smartphone className="h-5 w-5" />;
      case 'CARD': return <CreditCard className="h-5 w-5" />;
      case 'BANK': return <Landmark className="h-5 w-5" />;
      case 'CREDIT': return <HandCoins className="h-5 w-5" />;
      default: return <Wallet className="h-5 w-5" />;
    }
  }

  function pickCredit() {
    // Task 61 — the honest gates first, the method second.
    if (!online) {
      toast({ title: 'Credit needs connection', description: 'An admin must approve credit sales online — reconnect the terminal first.', variant: 'destructive' });
      return;
    }
    if (!customer) {
      toast({ title: 'Attach the customer first', description: 'Credit is recorded against a named customer account.', variant: 'destructive' });
      return;
    }
    if (customer.credit.limit <= 0) {
      toast({ title: 'No credit account', description: `${customer.name} has no approved credit. An admin sets it up in Purchase Credits (admin only).`, variant: 'destructive' });
      return;
    }
    pickMethod('CREDIT');
  }

  function pickMethod(type: string) {
    const existing = rows.findIndex((r) => r.method === type);
    if (existing >= 0) { setActiveIdx(existing); return; }
    if (remaining > 0) {
      setRows((rs) => [...rs, { method: type, amount: remaining }]);
      setActiveIdx(rows.length);
      return;
    }
    // Fully allocated — switch the active row over to the picked method.
    setRow(activeIdx, { method: type, reference: undefined, tendered: undefined });
  }

  function addSplit() {
    if (remaining <= 0) return;
    const used = new Set(rows.map((r) => r.method));
    const next = available.find((m) => !used.has(m.type)) ?? available[0];
    if (!next) return;
    setRows((rs) => [...rs, { method: next.type, amount: remaining }]);
    setActiveIdx(rows.length);
  }

  function removeRow(i: number) {
    setRows((rs) => rs.filter((_, idx) => idx !== i));
    setActiveIdx(0);
  }

  /** Cash tendered on the active cash row — the allocated amount clamps to what this row owes. */
  function setCashReceived(minor: number) {
    const othersPaid = rows.filter((_, idx) => idx !== activeIdx).reduce((s, r) => s + r.amount, 0) + loyaltyRedeemAmount;
    setRow(activeIdx, { tendered: minor, amount: Math.max(0, Math.min(minor, total - othersPaid)) });
  }

  const QUICK_AMOUNTS = [2000, 5000, 10000, 20000]; // GH₵ 20 / 50 / 100 / 200

  function submit() {
    if (paid !== total) {
      toast({ title: 'Payment incomplete', description: `Allocated ${formatMoney(paid)} of ${formatMoney(total)}.`, variant: 'destructive' });
      return;
    }
    const needsRef = rows.some((r) => (r.method === 'CARD' || r.method === 'MOMO' || r.method === 'BANK') && !r.reference);
    if (needsRef) {
      toast({ title: 'Reference required', description: 'Card, mobile money and bank payments need a transaction reference.', variant: 'destructive' });
      return;
    }
    if (!online && rows.some((r) => r.method !== 'CASH')) {
      toast({ title: 'Offline restriction', description: 'Only cash payments are allowed while offline. Card/mobile money require online verification.', variant: 'destructive' });
      return;
    }
    // Task 61 — credit rows need the admin approval at the till.
    if (creditAmount > 0) {
      if (!approverEmail.trim() || !approverPassword) {
        toast({ title: 'Admin approval required', description: 'An admin must enter their email and password to approve this credit sale.', variant: 'destructive' });
        return;
      }
      if (customer && creditAmount > customer.credit.available) {
        toast({ title: 'Over the credit limit', description: `${customer.name} has ${formatMoney(customer.credit.available)} of approved credit left (owes ${formatMoney(customer.credit.outstanding)} of a ${formatMoney(customer.credit.limit)} limit).`, variant: 'destructive' });
        return;
      }
    }
    onSubmit(
      rows.map((r) => ({ method: r.method, amount: r.amount, tendered: r.tendered ?? null, reference: r.reference ?? null })),
      creditAmount > 0 ? { approverEmail: approverEmail.trim(), approverPassword, note: creditNote.trim() || null } : null
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
        <GradientHeader
          title="Take payment"
          icon={<Wallet className="h-5 w-5" />}
          tone="green"
          description={<>{itemCount} item{itemCount === 1 ? '' : 's'} · <span className="font-semibold text-white">{formatMoney(total)}</span> due</>}
        />

        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-5" style={{ scrollbarWidth: 'thin' }}>
          {/* Applied payments — only in split mode */}
          {rows.length > 1 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Payments applied</p>
              {rows.map((r, i) => (
                <div
                  key={i}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${i === activeIdx ? 'border-emerald-600 bg-emerald-50' : 'bg-card'}`}
                >
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-sm" onClick={() => setActiveIdx(i)}>
                    <span className="text-muted-foreground">{methodIcon(r.method)}</span>
                    <span className="truncate">{methods.find((m) => m.type === r.method)?.name ?? r.method}</span>
                    <span className="ml-auto whitespace-nowrap font-medium tabular-nums">{formatMoney(r.amount)}</span>
                  </button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => removeRow(i)} aria-label="Remove payment">
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Payment method tiles */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Payment method</p>
            <div className="grid grid-cols-2 gap-3">
              {available.map((m) => {
                const selected = active?.method === m.type;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => pickMethod(m.type)}
                    aria-pressed={selected}
                    className={`flex h-14 items-center gap-2.5 rounded-lg border px-3 text-sm font-medium transition-colors ${
                      selected ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'bg-card hover:bg-muted/50'
                    }`}
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${selected ? 'bg-emerald-100 text-emerald-700' : 'bg-muted text-muted-foreground'}`}>
                      {methodIcon(m.type)}
                    </span>
                    <span className="truncate text-left">{m.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Task 61 — Purchase credit: an admin-approved account paying part
              (or all) of this sale on credit. Not a payment method row the
              admin configures — a built-in receivable with per-sale approval. */}
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-800">
              <HandCoins className="h-3.5 w-3.5" aria-hidden /> Purchase credit
              <span className="ml-auto text-[10px] font-normal normal-case text-amber-700/80">Admin approves at the till</span>
            </p>
            {customer ? (
              customer.credit.limit > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={pickCredit}
                    aria-pressed={!!creditRow}
                    className={`flex h-14 w-full items-center gap-2.5 rounded-lg border px-3 text-sm font-medium transition-colors ${
                      creditRow ? 'border-amber-500 bg-amber-100 text-amber-900' : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-50'
                    }`}
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${creditRow ? 'bg-amber-200 text-amber-800' : 'bg-amber-100 text-amber-700'}`}>
                      <HandCoins className="h-5 w-5" />
                    </span>
                    <span className="truncate text-left">Sell on credit
                      <span className="block text-[10px] font-normal text-amber-800/70">
                        {formatMoney(customer.credit.available)} available · owes {formatMoney(customer.credit.outstanding)}
                        {customer.credit.termsDays > 0 ? ` · ${customer.credit.termsDays}-day terms` : ' · 30-day terms'}
                      </span>
                    </span>
                  </button>
                </>
              ) : (
                <p className="text-[11px] leading-relaxed text-amber-900/80">
                  {customer.name} has no approved credit account. An admin sets one up in Purchase Credits — the till cannot invent credit.
                </p>
              )
            ) : (
              <p className="text-[11px] leading-relaxed text-amber-900/80">
                Attach a customer with an admin-approved credit account to put part of this sale on credit. Split payment: cash now, the rest on credit.
              </p>
            )}
          </div>

          {/* Task 61 — the admin approval block: required whenever a credit
              row exists. The approver's own credentials are re-verified
              server-side on the sale and recorded on the credit ledger. */}
          {creditAmount > 0 && (
            <div className="space-y-2.5 rounded-lg border border-amber-300 bg-white p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Admin approval — this credit sale</p>
              <div>
                <Label htmlFor="cred-approver-email" className="text-xs">Approver’s email (admin)</Label>
                <Input
                  id="cred-approver-email" type="email" autoComplete="off" spellCheck={false}
                  value={approverEmail} onChange={(e) => setApproverEmail(e.target.value)}
                  placeholder="admin@shop.com" className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="cred-approver-pw" className="text-xs">Approver’s password</Label>
                <Input
                  id="cred-approver-pw" type="password" autoComplete="off"
                  value={approverPassword} onChange={(e) => setApproverPassword(e.target.value)}
                  placeholder="Entered at the till, never stored" className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="cred-note" className="text-xs">Note (optional)</Label>
                <Input
                  id="cred-note" maxLength={300}
                  value={creditNote} onChange={(e) => setCreditNote(e.target.value)}
                  placeholder="e.g. repays Friday — agreed with madam" className="mt-1"
                />
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {formatMoney(creditAmount)} on credit for {customer?.name}. Only an admin with the credit permission can approve — their name goes on the record, an invoice is raised with the agreed due date, and the balance is tracked in Purchase Credits.
              </p>
            </div>
          )}

          {/* Pay online — Paystack (server-verified gateway collection) */}
          {gatewayConfigured && (
            <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Pay online — Paystack (verified)
              </p>
              {loyaltyRedeemAmount > 0 ? (
                <p className="text-[11px] text-emerald-900/70">Online collection is not offered when loyalty points are redeemed on this sale — remove the redemption to pay online, or take payment another way.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => onGatewayPick('mobile_money')}
                      className="flex h-14 items-center gap-2.5 rounded-lg border border-emerald-300 bg-white px-3 text-sm font-medium text-emerald-900 transition-colors hover:bg-emerald-50"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-100 text-emerald-700">
                        <Smartphone className="h-5 w-5" />
                      </span>
                      <span className="truncate text-left">Mobile Money
                        <span className="block text-[10px] font-normal text-muted-foreground">MTN · Telecel · AirtelTigo</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onGatewayPick('checkout')}
                      className="flex h-14 items-center gap-2.5 rounded-lg border border-emerald-300 bg-white px-3 text-sm font-medium text-emerald-900 transition-colors hover:bg-emerald-50"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-100 text-emerald-700">
                        <ExternalLink className="h-5 w-5" />
                      </span>
                      <span className="truncate text-left">Card / Bank
                        <span className="block text-[10px] font-normal text-muted-foreground">Paystack secure page</span>
                      </span>
                    </button>
                  </div>
                  <p className="text-[11px] text-emerald-900/70">The customer approves a phone prompt (MoMo) or pays on Paystack&rsquo;s secure page. The sale only completes after Paystack verifies the payment server-side.</p>
                </>
              )}
            </div>
          )}

          {/* Active payment editor */}
          {active && active.method === 'CASH' ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cash received</p>
              <MoneyInput
                value={active.tendered ?? active.amount}
                onChange={setCashReceived}
                className="h-12 border-2 border-emerald-600 text-2xl font-bold tabular-nums focus-visible:border-emerald-700"
              />
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCashReceived(dueForActive)}
                  className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100"
                >
                  Exact
                </button>
                {QUICK_AMOUNTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setCashReceived(q)}
                    className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100"
                  >
                    {CURRENCY_SYMBOL} {q / 100}
                  </button>
                ))}
              </div>
              {changeDue > 0 && (
                <div className="mt-3 flex items-center justify-between rounded-lg bg-emerald-50 px-4 py-3.5">
                  <span className="text-sm font-medium">Change due</span>
                  <span className="text-lg font-bold tabular-nums text-emerald-700">{formatMoney(changeDue)}</span>
                </div>
              )}
            </div>
          ) : active ? (
            <div className="space-y-3">
              {rows.length > 1 && (
                <div className="space-y-1.5">
                  <Label className="text-xs">Amount towards this sale</Label>
                  <MoneyInput
                    value={active.amount}
                    onChange={(v) => setRow(activeIdx, { amount: Math.max(0, Math.min(v, remaining + active.amount)) })}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Reference / approval code</Label>
                <Input
                  value={active.reference ?? ''}
                  onChange={(e) => setRow(activeIdx, { reference: e.target.value })}
                  placeholder="e.g. MP-240817.1432.A1B2"
                />
              </div>
              {activeMeta?.requiresReference === true && (
                <p className="text-[11px] text-muted-foreground">Recorded as pending verification — reconciled against the provider statement.</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Loyalty covers this sale in full — confirm to complete.</p>
          )}

          {remaining > 0 && (
            <Button variant="outline" className="w-full" onClick={addSplit}>
              <ArrowRightLeft className="h-4 w-4 mr-2" />Split payment — add {formatMoney(remaining)}
            </Button>
          )}

          {/* Totals breakdown */}
          <div className="space-y-1 border-t pt-3 text-sm">
            <div className="flex justify-between text-muted-foreground"><span>Subtotal</span><span className="tabular-nums">{formatMoney(subtotal)}</span></div>
            {discount > 0 && <div className="flex justify-between text-emerald-700"><span>Discounts</span><span className="tabular-nums">−{formatMoney(discount)}</span></div>}
            {loyaltyRedeemAmount > 0 && <div className="flex justify-between text-emerald-700"><span>Loyalty</span><span className="tabular-nums">−{formatMoney(loyaltyRedeemAmount)}</span></div>}
            <div className="flex justify-between pt-1 text-base font-bold"><span>Total due</span><span className="tabular-nums">{formatMoney(total)}</span></div>
          </div>
        </div>

        <div className="shrink-0 border-t bg-muted/60 px-5 sm:px-6 py-4">
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Back to sale</Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 sm:min-w-64"
              onClick={submit}
              disabled={submitting || paid !== total}
            >
              {submitting ? 'Processing…' : (
                <>
                  <CheckCircle2 className="h-4 w-4 mr-1.5" />
                  {changeDue > 0 ? `Confirm — change ${formatMoney(changeDue)}` : 'Complete sale'}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ======================= Receipt dialog =======================
function ReceiptDialog({ sale, queued, offlinePending, currencySymbol, onClose }: { sale: ReceiptData; queued?: boolean; offlinePending?: boolean; currencySymbol?: string; onClose: () => void }) {
  const [pcfg] = usePrinterConfig();
  const [printing, setPrinting] = useState(false);
  const { toast } = useToast();

  const onPrint = async () => {
    if (pcfg.method === 'browser') { printReceipt(); return; }
    setPrinting(true);
    try {
      const out = await printReceiptRaw(sale, pcfg, currencySymbol);
      if (!out.ok) toast({ title: 'Receipt printer', description: out.message, variant: 'destructive' });
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-sm flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
        <GradientHeader
          title="Sale complete"
          icon={<Receipt className="h-5 w-5" />}
          tone="green"
          description={<>{sale.org.name} · {sale.storefront?.name ?? sale.branch.name} · Receipt <span className="font-semibold text-white">{sale.code}</span></>}
        />

        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 pt-4 pb-8" style={{ scrollbarWidth: 'thin' }}>
        {queued && (
          <div className="mb-3 rounded-lg border border-gold-300 bg-gold-50/70 px-3 py-2.5 text-xs text-gold-900">
            <p className="font-semibold flex items-center gap-1.5"><Printer className="h-3.5 w-3.5" /> No printer at this shop — receipt {sale.code} is queued</p>
            <p className="mt-0.5 text-gold-800/90">The main shop can print it (with the other shops&rsquo; receipts) from the Receipt Print Center — or print it here if a printer is connected.</p>
          </div>
        )}
        {/* Task 67 — offline sales complete WITH a receipt at the till; this is
            the honest note that the official RCP- code arrives at sync. */}
        {offlinePending && (
          <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <p className="font-semibold flex items-center gap-1.5"><CloudOff className="h-3.5 w-3.5" /> Offline sale — saved on this till with the exact sale time</p>
            <p className="mt-0.5 text-amber-800/90">It syncs automatically when the connection returns. The official receipt number (RCP-…) then replaces the temporary {sale.code} — the date and time on this receipt are the true moment of sale.</p>
          </div>
        )}
        {/* maxWidth follows the terminal's configured paper width (Settings → Devices). */}
        <div id="receipt-print" className="receipt-print text-xs font-mono bg-white text-slate-900 border rounded-lg p-4 mx-auto" style={{ maxWidth: `${pcfg.paper}mm` }}>
          <div className="text-center">
            <Image src="/brand/logo-emblem-192.png" alt="Repent Enterprise" width={192} height={110} className="mx-auto mb-1.5 h-12 w-auto" />
            <p className="font-bold text-sm">{sale.org.name}</p>
            <p>{sale.storefront ? `${sale.storefront.name} — ` : ''}{sale.branch.name}</p>
            {sale.branch.address && <p>{sale.branch.address}</p>}
            {sale.branch.phone && <p>Tel: {sale.branch.phone}</p>}
            <p>Receipt: {sale.code}</p>
            {offlinePending && <p className="font-semibold">OFFLINE SALE — sync pending</p>}
            <p>{new Date(sale.createdAt).toLocaleString('en-GB')}</p>
            <p>Cashier: {sale.user.name}</p>
            <p>Customer: {sale.customer?.name ?? 'Walk-in'}</p>
          </div>
          <div className="border-t border-dashed my-2" />
          <table className="w-full">
            <tbody>
              {sale.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-0.5">{l.productName}
                    <span className="block text-[10px] text-slate-500">{l.sku}</span>
                    <span className="text-[10px] text-slate-500">{l.qty} × {formatMoney(l.unitPrice)}{l.discount > 0 ? ` − ${formatMoney(l.discount)}` : ''}</span>
                  </td>
                  <td className="py-0.5 text-right align-top whitespace-nowrap">{formatMoney(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-dashed my-2" />
          <div className="space-y-0.5">
            <div className="flex justify-between"><span>Subtotal</span><span>{formatMoney(sale.subtotal)}</span></div>
            {sale.discountTotal > 0 && <div className="flex justify-between"><span>Discounts</span><span>−{formatMoney(sale.discountTotal)}</span></div>}
            {sale.taxTotal > 0 && <div className="flex justify-between"><span>{sale.org.taxInclusive ? 'Tax (incl.)' : 'Tax'}</span><span>{formatMoney(sale.taxTotal)}</span></div>}
            <div className="flex justify-between font-bold text-sm"><span>TOTAL</span><span>{formatMoney(sale.total)}</span></div>
            {sale.payments.map((p) => {
              const over = p.method === 'CASH' && p.tendered != null && p.tendered > p.amount;
              const baseLabel = over
                ? 'Cash tendered'
                : p.method === 'MOMO' ? 'Mobile Money'
                  : p.method === 'CARD' ? 'Card'
                    : p.method === 'CREDIT' ? `Credit${sale.invoice ? ` (${sale.invoice.number})` : ''}`
                      : p.method;
              const label = p.gatewayPaymentId && !over ? `${baseLabel} — Paystack ✓` : baseLabel;
              return (
                <div key={p.id} className="flex justify-between">
                  <span>{label}{!over && p.reference ? ` (${p.reference})` : ''}</span>
                  <span>{formatMoney(over ? p.tendered! : p.amount)}</span>
                </div>
              );
            })}
            {/* Task 61 — the credit balance this customer owes for this sale: an invoice with the agreed due date. */}
            {sale.invoice && (
              <>
                <div className="flex justify-between font-bold">
                  <span>BALANCE DUE</span>
                  <span>{formatMoney(sale.invoice.total)}</span>
                </div>
                {sale.invoice.dueDate && (
                  <div className="flex justify-between text-[10px] text-slate-600">
                    <span>Repay by</span>
                    <span>{new Date(sale.invoice.dueDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  </div>
                )}
              </>
            )}
            {sale.changeDue > 0 && <div className="flex justify-between font-bold"><span>CHANGE</span><span>{formatMoney(sale.changeDue)}</span></div>}
            {sale.pointsEarned > 0 && <div className="flex justify-between"><span>Loyalty earned</span><span>{sale.pointsEarned} pts</span></div>}
          </div>
          <div className="border-t border-dashed my-2" />
          <p className="text-center italic text-[10px]">Thank you for shopping with us!</p>
          {customFooterLines(sale.org.receiptFooter).map((l) => (
            <div key={l} className="text-center text-[10px]">{l}</div>
          ))}
          {/* Permanent credit — always on every receipt, never editable */}
          <div className="pt-0.5 text-center text-[10px] font-medium">{BRAND_CREDIT}</div>
        </div>
        </div>

        <div className="shrink-0 border-t bg-muted/60 px-5 sm:px-6 py-4">
          <DialogFooter>
            {pcfg.method !== 'browser' && (
              <Button
                variant="outline" disabled={printing}
                onClick={() => { void kickCashDrawer(pcfg).then((out) => { if (!out.ok) toast({ title: 'Cash drawer', description: out.message, variant: 'destructive' }); }); }}
                title="Open the cash drawer through the printer"
              >
                <Banknote className="h-4 w-4 mr-2" />Drawer
              </Button>
            )}
            <Button variant="outline" disabled={printing} onClick={() => { void onPrint(); }}>
              <Printer className="h-4 w-4 mr-2" />{printing ? 'Sending…' : pcfg.method === 'browser' ? 'Print receipt' : 'Print thermal copy'}
            </Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={onClose}>Done</Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ======================= Register dialog (cash movement / close) =======================
function RegisterDialog({ open, onOpenChange, sessionId, onClosed }: {
  open: boolean; onOpenChange: (o: boolean) => void; sessionId: string; onClosed: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<'menu' | 'payout' | 'payin' | 'close'>('menu');
  const [amount, setAmount] = useState(0);
  const [reason, setReason] = useState('');
  const [counted, setCounted] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sessionInfo, setSessionInfo] = useState<any>(null);

  useEffect(() => {
    if (open && mode === 'close') {
      apiGet<{ items: any[] }>('/api/registers/sessions?status=OPEN').then((res) => {
        setSessionInfo(res.items.find((s: any) => s.id === sessionId) ?? null);
      }).catch(() => setSessionInfo(null));
    }
  }, [open, mode, sessionId]);

  async function cashMovement(type: 'PAYIN' | 'PAYOUT') {
    setBusy(true);
    try {
      await apiPost('/api/registers/cash-movement', { sessionId, type, amount, reason });
      toast({ title: type === 'PAYOUT' ? 'Cash paid out' : 'Cash added', description: `${formatMoney(amount)} recorded.` });
      setMode('menu'); setAmount(0); setReason('');
    } catch (err) {
      toast({ title: 'Failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  async function closeRegister() {
    setBusy(true);
    try {
      const res = await apiPost<any>('/api/registers/close', { sessionId, countedCash: counted });
      toast({
        title: 'Register closed',
        description: `Expected ${formatMoney(res.expectedCash)}, counted ${formatMoney(res.countedCash)}, variance ${formatMoney(res.variance)}.`,
      });
      await onClosed();
    } catch (err) {
      toast({ title: 'Could not close register', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (o) setMode('menu'); }}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
        <GradientHeader title="Register management" description="Cash movements and end-of-day cash-up." icon={<Wallet className="h-5 w-5" />} tone="navy" />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4" style={{ scrollbarWidth: 'thin' }}>
        {mode === 'menu' && (
          <div className="grid grid-cols-3 gap-2">
            <Button variant="outline" className="h-20 flex-col gap-1" onClick={() => setMode('payout')}><LogOut className="h-5 w-5" />Pay out</Button>
            <Button variant="outline" className="h-20 flex-col gap-1" onClick={() => setMode('payin')}><LogIn className="h-5 w-5" />Add cash</Button>
            <Button variant="outline" className="h-20 flex-col gap-1 border-rose-300 text-rose-700 hover:bg-rose-50" onClick={() => setMode('close')}><Receipt className="h-5 w-5" />Close (cash-up)</Button>
          </div>
        )}

        {(mode === 'payout' || mode === 'payin') && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Amount</Label>
              <MoneyInput value={amount} onChange={setAmount} />
            </div>
            <div className="space-y-1.5">
              <Label>Reason</Label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'payout' ? 'e.g. transport payment, purchase of supplies' : 'e.g. additional change'} />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setMode('menu')}>Back</Button>
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" disabled={busy || amount <= 0 || !reason.trim()} onClick={() => cashMovement(mode === 'payout' ? 'PAYOUT' : 'PAYIN')}>
                {busy ? 'Recording…' : 'Record'}
              </Button>
            </div>
          </div>
        )}

        {mode === 'close' && (
          <div className="space-y-3">
            {!sessionInfo ? <p className="text-sm text-muted-foreground">Loading session totals…</p> : (
              <div className="text-sm space-y-1 rounded-lg border p-3 bg-muted/30">
                <div className="flex justify-between"><span>Opening float</span><span><Money minor={sessionInfo.openingFloat} /></span></div>
                <div className="flex justify-between"><span>Cash sales</span><span><Money minor={sessionInfo.cashSales} /></span></div>
                <div className="flex justify-between"><span>Pay-ins</span><span><Money minor={sessionInfo.payins} /></span></div>
                <div className="flex justify-between"><span>Pay-outs</span><span>−<Money minor={sessionInfo.payouts} /></span></div>
                <div className="flex justify-between font-semibold pt-1 border-t"><span>Expected cash</span><span><Money minor={sessionInfo.expectedCash} /></span></div>
                <div className="flex justify-between text-muted-foreground text-xs pt-1"><span>Card / MoMo / Bank (not cash)</span><span>{formatMoney(sessionInfo.cardTotal + sessionInfo.momoTotal + sessionInfo.bankTotal)}</span></div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Counted cash in drawer</Label>
              <MoneyInput value={counted} onChange={setCounted} />
              {sessionInfo && counted > 0 && (
                <p className={`text-xs ${counted - sessionInfo.expectedCash === 0 ? 'text-emerald-700' : 'text-amber-600'}`}>
                  Variance: {formatMoney(counted - sessionInfo.expectedCash)}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setMode('menu')}>Back</Button>
              <Button className="flex-1 bg-rose-600 hover:bg-rose-700 text-white" disabled={busy || counted <= 0} onClick={closeRegister}>
                {busy ? 'Closing…' : 'Close register'}
              </Button>
            </div>
          </div>
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ======================= Paystack online payment dialog =======================
// Phase 'collect': pick the MoMo network + phone (or confirm hosted checkout).
// Phase 'waiting': the customer approves on their phone — the POS polls the
// server, which re-verifies with Paystack on every check.
// Phase 'failed': retry (new attempt, new reference) or void the unpaid sale.
function GatewayPayDialog({
  state, busy, providers, cartTotal, onStart, onCheckNow, onCancel, onRetry, onVoid, onClose,
}: {
  state: GatewayDialogState;
  busy: boolean;
  providers: { code: string; label: string; prefixes: string[] }[];
  cartTotal: number;
  onStart: (channel: 'mobile_money' | 'checkout', provider?: string, phone?: string, saleId?: string) => void;
  onCheckNow: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onVoid: () => void;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState(state.momoProvider ?? providers[0]?.code ?? 'mtn');
  const [phone, setPhone] = useState(state.phone ?? '');
  const amount = state.total ?? cartTotal;
  const isResume = !!state.saleCode;

  const phoneDigits = phone.replace(/[\s\-()]/g, '');
  const phoneValid = /^(\+233|233|0)\d{9}$/.test(phoneDigits);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
        <GradientHeader
          title={state.phase === 'waiting' ? 'Waiting for approval' : state.phase === 'failed' ? 'Payment not completed' : 'Pay online — Paystack'}
          icon={<ShieldCheck className="h-5 w-5" />}
          tone="green"
          description={<>{isResume ? <>Sale <span className="font-semibold text-white">{state.saleCode}</span> · </> : null}<span className="font-semibold text-white">{formatMoney(amount)}</span> to collect{state.reference ? <> · ref <span className="text-white/80">{state.reference}</span></> : null}</>}
        />

        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4" style={{ scrollbarWidth: 'thin' }}>
          {state.phase === 'collect' && state.channel === 'mobile_money' && (
            <>
              <div className="space-y-1.5">
                <Label>Customer&rsquo;s Mobile Money network</Label>
                <div className="grid grid-cols-3 gap-2">
                  {providers.map((p) => (
                    <button
                      key={p.code} type="button" aria-pressed={provider === p.code}
                      onClick={() => setProvider(p.code)}
                      className={`flex h-14 flex-col items-center justify-center rounded-lg border text-xs font-medium transition-colors ${
                        provider === p.code ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'bg-card hover:bg-muted/50'
                      }`}
                    >
                      <Smartphone className="mb-1 h-4 w-4" aria-hidden />
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gw-phone">Customer&rsquo;s MoMo phone number</Label>
                <Input
                  id="gw-phone" inputMode="tel" autoComplete="off"
                  value={phone} onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 024 123 4567" className="h-12 border-2 border-emerald-600 text-lg font-semibold"
                />
                <p className="text-[11px] text-muted-foreground">
                  Paystack will push an approval prompt to this phone. The customer confirms with their MoMo PIN — the sale completes only after Paystack verifies the payment.
                </p>
              </div>
            </>
          )}

          {state.phase === 'collect' && state.channel === 'checkout' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-4 py-3">
                <span className="text-sm font-medium">Amount to collect</span>
                <span className="text-lg font-bold tabular-nums text-emerald-700">{formatMoney(amount)}</span>
              </div>
              <p className="text-sm text-muted-foreground">
                A secure Paystack checkout page opens for the customer to pay by card, mobile money or bank transfer. When they finish, you return here automatically and the sale completes after Paystack verifies the payment.
              </p>
            </div>
          )}

          {state.phase === 'waiting' && (
            <div className="space-y-4 text-center">
              <div className="flex justify-center">
                <Loader2 className="h-10 w-10 animate-spin text-emerald-600" aria-hidden />
              </div>
              <p className="text-sm font-medium">{state.displayText ?? 'Ask the customer to approve the payment prompt on their phone…'}</p>
              {state.phone && <p className="text-xs text-muted-foreground">Sent to {state.phone} · {providers.find((p) => p.code === state.momoProvider)?.label ?? 'Mobile Money'}</p>}
              <p className="text-[11px] text-muted-foreground">Checking with Paystack every few seconds — you can also check manually.</p>
              <Button variant="outline" className="w-full" disabled={busy} onClick={onCheckNow}>
                <RefreshCw className="h-4 w-4 mr-2" />Check payment status now
              </Button>
            </div>
          )}

          {state.phase === 'failed' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                <p className="font-semibold">This attempt did not complete</p>
                <p className="mt-1 text-[13px]">{state.message ?? 'The payment was not completed.'}</p>
              </div>
              <p className="text-xs text-muted-foreground">
                {state.saleCode ? <>Sale <span className="font-semibold text-foreground">{state.saleCode}</span> stays unpaid</> : 'The sale stays unpaid'} — nothing was deducted from stock and no money is owed. Retry with a new payment request, or void the sale and take payment another way.
              </p>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t bg-muted/60 px-5 sm:px-6 py-4">
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {state.phase === 'collect' && state.channel === 'mobile_money' && (
              <>
                <Button variant="outline" onClick={onClose}>Back to sale</Button>
                <Button
                  className="bg-emerald-600 hover:bg-emerald-700 sm:min-w-56"
                  disabled={busy || !phoneValid}
                  onClick={() => onStart('mobile_money', provider, phoneDigits)}
                >
                  {busy ? 'Sending request…' : <><Smartphone className="h-4 w-4 mr-1.5" />Request {formatMoney(amount)}</>}
                </Button>
              </>
            )}
            {state.phase === 'collect' && state.channel === 'checkout' && (
              <>
                <Button variant="outline" onClick={onClose}>Back to sale</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700 sm:min-w-56" disabled={busy} onClick={() => onStart('checkout')}>
                  {busy ? 'Opening…' : <><ExternalLink className="h-4 w-4 mr-1.5" />Open Paystack checkout</>}
                </Button>
              </>
            )}
            {state.phase === 'waiting' && (
              <>
                <Button variant="outline" disabled={busy} onClick={onCancel}><Ban className="h-4 w-4 mr-1.5" />Cancel payment</Button>
                <Button variant="outline" disabled={busy} onClick={onClose}>Work on another sale</Button>
              </>
            )}
            {state.phase === 'failed' && (
              <>
                {/* Task 73: only offer voiding when there is something to void —
                    a prepared sale (saleId) or a live attempt (reference). */}
                {(state.saleId || state.reference) && (
                  <Button variant="outline" className="text-rose-700 hover:text-rose-800 hover:bg-rose-50" disabled={busy} onClick={onVoid}>
                    <Ban className="h-4 w-4 mr-1.5" />Void this sale
                  </Button>
                )}
                <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={busy} onClick={onRetry}>
                  <RefreshCw className="h-4 w-4 mr-1.5" />Retry payment
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ======================= Pending online payments tray =======================
function PendingTrayDialog({
  open, onOpenChange, items, loading, busy, onCheck, onRetry, onRetryCheckout, onVoid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  items: PendingSaleRow[];
  loading: boolean;
  busy: boolean;
  onCheck: (row: PendingSaleRow) => Promise<void>;
  onRetry: (row: PendingSaleRow) => void;
  onRetryCheckout: (row: PendingSaleRow) => void;
  onVoid: (row: PendingSaleRow) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden p-0 gap-0 [&_[data-slot=dialog-close]]:text-white/80 [&_[data-slot=dialog-close]]:hover:text-white">
        <GradientHeader
          title="Pending online payments"
          icon={<Radio className="h-5 w-5" />}
          description="Unpaid sales waiting on a Paystack confirmation, retry or cancellation."
        />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-6 py-4" style={{ scrollbarWidth: 'thin' }}>
          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No pending online payments at this branch.</p>
          ) : (
            <ul className="space-y-3">
              {items.map((row) => (
                <li key={row.saleId} className="rounded-lg border p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{row.code}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(row.createdAt).toLocaleString('en-GB')} · {row.cashier}
                        {row.storefrontName ? ` · ${row.storefrontName}` : ''} · {row.itemCount} item{row.itemCount === 1 ? '' : 's'}
                      </p>
                      {row.latestAttempt && (
                        <p className="text-[11px] text-muted-foreground">
                          Last attempt: {row.latestAttempt.channel === 'mobile_money' ? (row.latestAttempt.momoProvider ?? 'MoMo') : 'Checkout'}
                          {row.latestAttempt.phone ? ` ${row.latestAttempt.phone}` : ''} · {row.latestAttempt.status}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-sm font-bold tabular-nums">{formatMoney(row.total)}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {row.latestAttempt && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void onCheck(row)}>
                        <RefreshCw className="h-3.5 w-3.5 mr-1" />Check status
                      </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => onRetry(row)}>
                      <Smartphone className="h-3.5 w-3.5 mr-1" />Retry MoMo
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => onRetryCheckout(row)}>
                      <CreditCard className="h-3.5 w-3.5 mr-1" />Checkout
                    </Button>
                    <Button size="sm" variant="ghost" className="text-rose-700 hover:text-rose-800 hover:bg-rose-50" disabled={busy} onClick={() => void onVoid(row)}>
                      <Ban className="h-3.5 w-3.5 mr-1" />Void
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
