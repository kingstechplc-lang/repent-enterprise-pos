'use client';
// Repent Enterprise — Receipt Print Center (centralized receipt printing).
// One thermal printer for the whole business: shops marked "No printer" in
// Storefronts & Shops queue every completed sale here. The main shop prints
// the pending receipts in ONE batch (browser dialog or raw ESC/POS), and a
// shop that later connects its own printer can drain its own queue the same
// way. Printed receipts stay in the history for reprints.
// Developed and Powered by KINGSTECH PLC.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost, qs, errorMessage } from '@/lib/api-client';
import { BRAND_CREDIT, customFooterLines } from '@/lib/branding';
import { escapeHtml } from '@/lib/peripherals/escape-html';
import { browserPrintHtml, loadPrinterConfig, printReceiptRaw, usePrinterConfig } from '@/lib/peripherals/printer';
import type { ReceiptPrintData } from '@/lib/peripherals/escpos';
import { useApp } from '../app/store';
import {
  PageHeader, DataTable, Badge2, Money, StatCard, EmptyState, formatDate, type Column,
} from '../app/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  Printer, Store, Clock3, Loader2, Scissors, ReceiptText, Check,
} from 'lucide-react';

// ============================== Types ======================================

type ReceiptPayload = {
  id: string; code: string; createdAt: string;
  subtotal: number; discountTotal: number; taxTotal: number; total: number;
  changeDue: number; pointsEarned: number; note: string | null;
  lines: { productName: string; sku: string; qty: number; unitPrice: number; discount: number; lineTotal: number }[];
  payments: { method: string; amount: number; tendered: number | null; reference: string | null }[];
  branch: { name: string; address: string | null; phone: string | null };
  storefront: { name: string } | null;
  user: { name: string };
  customer: { name: string } | null;
  org: { name: string; receiptFooter: string | null; taxInclusive: boolean; currencySymbol: string };
};

type QueueItem = {
  id: string;
  status: 'PENDING' | 'PRINTED';
  createdAt: string;
  printedAt: string | null;
  printedBy: string | null;
  sale: {
    id: string; code: string; createdAt: string; status: string; channel: string; total: number;
    branchName: string; storefrontName: string | null; cashierName: string;
    receipt?: ReceiptPayload;
  };
};

type QueueResponse = {
  items: QueueItem[];
  pendingByShop: { id: string; name: string; branchName: string; pending: number }[];
};

// ============================== Receipt HTML ===============================
// One thermal-width receipt as standalone HTML for the batch browser print.
// Mirrors the on-screen POS / Sales History receipt — logo, org, shop, address
// & phone, SKU lines, totals with TENDERED + CHANGE, thank-you and footers —
// so a centrally printed receipt is indistinguishable from a shop one.

function receiptHtml(r: ReceiptPayload, symbol: string, paper: 58 | 80): string {
  const m = (n: number) => `${symbol} ${(n / 100).toFixed(2)}`;
  const e = escapeHtml;
  const methodLabel = (p: ReceiptPayload['payments'][number]) =>
    p.method === 'MOMO' ? 'Mobile Money' : e(p.method[0] + p.method.slice(1).toLowerCase());

  const lineRows = r.lines.map((l) => `
    <tr>
      <td class="name">${e(l.productName)}${l.sku ? `<span class="sub">${e(l.sku)}</span>` : ''}<span class="sub">${l.qty} &times; ${m(l.unitPrice)}${l.discount > 0 ? ` &minus; ${m(l.discount)}` : ''}</span></td>
      <td class="amt">${m(l.lineTotal)}</td>
    </tr>`).join('');

  // Payments: when cash was over-tendered (e.g. GH₵ 400 for a GH₵ 395 sale)
  // show what the customer HANDED OVER, not the allocated total — otherwise
  // "amount paid" always reads as exactly the sale total and the change is
  // never explained.
  const paymentRows = r.payments.map((p) => {
    const over = p.method === 'CASH' && p.tendered != null && p.tendered > p.amount;
    return `<tr><td>${over ? 'Cash tendered' : methodLabel(p)}${!over && p.reference ? ` (${e(p.reference)})` : ''}</td><td class="amt">${m(over ? p.tendered! : p.amount)}</td></tr>`;
  }).join('');

  const meta = [
    ['Receipt', e(r.code)],
    ['Date', new Date(r.createdAt).toLocaleString('en-GB')],
    ['Cashier', e(r.user.name)],
    ['Customer', e(r.customer?.name ?? 'Walk-in')],
  ].map(([k, v]) => `<tr><td class="muted">${k}</td><td class="amt">${v}</td></tr>`).join('');

  const totals = [
    ['Subtotal', m(r.subtotal)],
    ...(r.discountTotal > 0 ? [['Discounts', `&minus;${m(r.discountTotal)}`]] : []),
    ...(r.taxTotal > 0 ? [[r.org.taxInclusive ? 'Tax (incl.)' : 'Tax', m(r.taxTotal)]] : []),
  ].map(([k, v]) => `<tr><td>${k}</td><td class="amt">${v}</td></tr>`).join('');

  const footers = [...customFooterLines(r.org.receiptFooter), BRAND_CREDIT]
    .map((l) => `<div class="foot">${e(l)}</div>`).join('');

  return `
  <div class="receipt">
    <div class="head">
      <img src="/brand/logo-emblem-192.png" alt="" />
      <div class="org">${e(r.org.name)}</div>
      <div>${e(r.storefront ? `${r.storefront.name} — ` : '')}${e(r.branch.name)}</div>
      ${r.branch.address ? `<div>${e(r.branch.address)}</div>` : ''}
      ${r.branch.phone ? `<div>Tel: ${e(r.branch.phone)}</div>` : ''}
    </div>
    <div class="rule"></div>
    <table class="meta">${meta}</table>
    <div class="rule"></div>
    <table class="lines">${lineRows}</table>
    <div class="rule"></div>
    <table class="totals">${totals}</table>
    <table class="totals grand">
      <tr><td class="total-label">TOTAL</td><td class="amt total-label">${m(r.total)}</td></tr>
      ${paymentRows}
      ${r.changeDue > 0 ? `<tr><td class="change-label">CHANGE</td><td class="amt change-label">${m(r.changeDue)}</td></tr>` : ''}
      ${r.pointsEarned > 0 ? `<tr><td>Loyalty earned</td><td class="amt">${r.pointsEarned} pts</td></tr>` : ''}
    </table>
    <div class="rule"></div>
    <div class="thanks">Thank you for shopping with us!</div>
    ${footers}
  </div>`;
}

// Styles for the thermal roll: every receipt sits at the CONFIGURED paper width
// (58/80 mm) — browserPrintHtml() then emits a valid
// `@page { size: <paper>mm <measured>mm }` rule so the printout is truly
// thermal-sized, never an A4 sheet with a narrow strip on it.
const batchStyle = (paper: 58 | 80): string => `
  .receipt { width: ${paper}mm; box-sizing: border-box; padding: 1mm 2mm 3mm; margin: 0 auto; font-size: ${paper === 58 ? 11 : 12}px; line-height: 1.4; }
  .head { text-align: center; }
  .head img { height: ${paper === 58 ? 10 : 13}mm; }
  .org { font-size: ${paper === 58 ? 12 : 14}px; font-weight: 700; text-transform: uppercase; }
  .rule { border-top: 1px dashed #000; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 1px 0; }
  .meta td { padding: 0.5px 0; }
  .muted { color: #444; }
  .name { padding-right: 6px; }
  .sub { display: block; font-size: 10px; color: #444; }
  .amt { text-align: right; white-space: nowrap; }
  .total-label { font-weight: 700; font-size: ${paper === 58 ? 12.5 : 14}px; }
  .change-label { font-weight: 700; font-size: ${paper === 58 ? 12 : 13}px; }
  .thanks { text-align: center; font-style: italic; font-size: ${paper === 58 ? 10.5 : 11}px; margin-top: 2px; }
  .foot { text-align: center; font-size: 10px; margin-top: 1px; }
  .cut { border-top: 1.5px dashed #000; margin: 5mm 2mm 0; text-align: center; font-size: 10px; color: #555; padding-top: 2mm; }
`;

const CUT_LINE = '<div class="cut">&#9986; &mdash; cut here &mdash; &#9986;</div>';

function batchHtml(receipts: ReceiptPayload[], symbol: string, paper: 58 | 80): string {
  // Each receipt (plus its trailing cut line) is wrapped in a .unit —
  // browserPrintHtml() measures units and chunks oversized batches at these
  // boundaries, so a cut line is never orphaned from its receipt.
  return `<style>${batchStyle(paper)}</style>` + receipts
    .map((r, i) => `<div class="unit">${receiptHtml(r, symbol, paper)}${i < receipts.length - 1 ? CUT_LINE : ''}</div>`)
    .join('');
}

/** Map a queue receipt payload onto the raw ESC/POS document shape. */
function toRaw(r: ReceiptPayload): ReceiptPrintData {
  return {
    id: r.id, code: r.code, createdAt: r.createdAt,
    subtotal: r.subtotal, discountTotal: r.discountTotal, taxTotal: r.taxTotal,
    total: r.total, changeDue: r.changeDue, pointsEarned: r.pointsEarned, note: r.note,
    lines: r.lines, payments: r.payments,
    branch: r.branch, storefront: r.storefront, user: r.user, customer: r.customer,
    org: { name: r.org.name, receiptFooter: r.org.receiptFooter, taxInclusive: r.org.taxInclusive },
  };
}

// ============================== Module =====================================

export default function PrintCenterModule() {
  const { org, user, storefronts } = useApp();
  const { toast } = useToast();
  const [pcfg] = usePrinterConfig();

  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'PRINTED' | 'ALL'>('PENDING');
  const [shopFilter, setShopFilter] = useState('');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [pendingByShop, setPendingByShop] = useState<QueueResponse['pendingByShop']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  // Receipts ticked for a SPECIFIC print — print exactly these, not the whole queue.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const shopLocked = !!user?.storefrontId;
  const ccy = org?.currencySymbol ?? 'GH₵';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await apiGet<QueueResponse>(`/api/print-queue${qs({
        status: statusFilter,
        withSales: 'true',
        limit: 100,
        ...(shopFilter ? { storefrontId: shopFilter } : {}),
      })}`);
      setItems(d.items ?? []);
      setPendingByShop(d.pendingByShop ?? []);
    } catch (err) {
      setError(errorMessage(err));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, shopFilter]);

  useEffect(() => { void load(); }, [load]);

  // Auto-refresh while receipts are waiting — the queue fills as shops sell.
  useEffect(() => {
    if (statusFilter !== 'PENDING') return;
    const t = window.setInterval(() => { void load(); }, 60_000);
    return () => window.clearInterval(t);
  }, [load, statusFilter]);

  const pendingItems = useMemo(() => items.filter((i) => i.status === 'PENDING' && i.sale.status !== 'VOID' && i.sale.receipt), [items]);
  const totalPending = useMemo(() => pendingByShop.reduce((s, x) => s + x.pending, 0), [pendingByShop]);
  const oldestPending = useMemo(() => {
    const times = pendingItems.map((i) => new Date(i.createdAt).getTime()).sort((a, b) => a - b);
    return times.length > 0 ? new Date(times[0]) : null;
  }, [pendingItems]);

  // Rows printable in the CURRENT view (receipt data present, sale not voided).
  const printableIn = useMemo(
    () => items.filter((i) => !!i.sale.receipt && i.sale.status !== 'VOID'),
    [items],
  );
  const allInSelected = printableIn.length > 0 && printableIn.every((i) => selected.has(i.id));
  const toggleOne = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setSelected(allInSelected ? new Set() : new Set(printableIn.map((i) => i.id)));

  // Filters change the rows on screen — never keep a stale selection across views.
  useEffect(() => { setSelected(new Set()); }, [statusFilter, shopFilter]);

  const markPrinted = async (ids: string[]) => {
    try {
      await apiPost('/api/print-queue', { ids });
    } catch (err) {
      toast({ title: 'Could not update the queue', description: errorMessage(err), variant: 'destructive' });
    }
  };

  /** Dispatch receipts to the configured printer; mark them printed after. */
  const printItems = async (batch: QueueItem[]) => {
    const printable = batch.filter((i) => i.status === 'PENDING' || i.status === 'PRINTED')
      .filter((i) => i.sale.receipt && i.sale.status !== 'VOID');
    if (printable.length === 0) {
      toast({ title: 'Nothing to print', description: 'No printable receipts in this selection.' });
      return;
    }
    setPrinting(true);
    try {
      const cfg = loadPrinterConfig();
      const dispatched: string[] = [];
      if (cfg.method === 'browser') {
        // One document, one print dialog — receipts separated by cut lines.
        browserPrintHtml(batchHtml(printable.map((i) => i.sale.receipt!), ccy, cfg.paper), { widthMm: cfg.paper });
        dispatched.push(...printable.map((i) => i.id));
        toast({
          title: `Print ${printable.length} receipt${printable.length === 1 ? '' : 's'}`,
          description: 'One document with cut lines was sent to the print dialog — cut between receipts after printing.',
        });
      } else {
        // Raw transports (USB / Local bridge): one ESC/POS stream per receipt.
        let ok = 0; let failed = 0;
        for (const i of printable) {
          const out = await printReceiptRaw(toRaw(i.sale.receipt!), cfg, ccy);
          if (out.ok) { dispatched.push(i.id); ok += 1; } else { failed += 1; }
        }
        toast({
          title: failed === 0 ? `Printed ${ok} receipt${ok === 1 ? '' : 's'}` : `Printed ${ok}, ${failed} failed`,
          description: failed === 0 ? undefined : 'Check the printer and retry the failed receipts from history.',
          variant: failed === 0 ? undefined : 'destructive',
        });
      }
      if (dispatched.length > 0) await markPrinted(dispatched);
      await load();
    } catch (err) {
      toast({ title: 'Printing failed', description: errorMessage(err), variant: 'destructive' });
    } finally {
      setPrinting(false);
    }
  };

  const printAllPending = async () => {
    if (totalPending === 0 && pendingItems.length === 0) {
      toast({ title: 'Nothing to print', description: 'No receipts are waiting in the queue.' });
      return;
    }
    try {
      // Fetch the FULL pending batch (up to 200) regardless of the table view.
      const d = await apiGet<QueueResponse>(`/api/print-queue?status=PENDING&withSales=true&limit=200${shopFilter ? `&storefrontId=${shopFilter}` : ''}`);
      const batch = (d.items ?? []).filter((i) => i.sale.receipt && i.sale.status !== 'VOID');
      if (batch.length === 0) {
        toast({ title: 'Nothing to print', description: 'No receipts are waiting in the queue.' });
        return;
      }
      await printItems(batch);
    } catch (err) {
      toast({ title: 'Could not load the queue', description: errorMessage(err), variant: 'destructive' });
    }
  };

  /** Print exactly the ticked receipts — the specific print the queue is for. */
  const printSelected = async () => {
    const batch = items.filter((i) => selected.has(i.id));
    if (batch.length === 0) return;
    await printItems(batch);
    setSelected(new Set());
  };

  const methodLabel = pcfg.method === 'browser' ? 'Browser print dialog' : pcfg.method === 'webusb' ? 'USB thermal printer' : `Local bridge → ${pcfg.bridgeHost || '127.0.0.1'}:${pcfg.bridgePort}`;

  const columns: Column<QueueItem>[] = [
    {
      key: 'select',
      header: '',
      className: 'w-10 pr-0',
      render: (i) => (i.sale.receipt && i.sale.status !== 'VOID' ? (
        <Checkbox
          checked={selected.has(i.id)}
          disabled={printing}
          onCheckedChange={() => toggleOne(i.id)}
          aria-label={`Select receipt ${i.sale.code} for printing`}
        />
      ) : null),
    },
    {
      key: 'receipt',
      header: 'Receipt',
      render: (i) => (
        <div className="min-w-0">
          <p className="font-medium flex items-center gap-1.5">
            <ReceiptText className="h-4 w-4 text-gold-600 shrink-0" aria-hidden />
            <span className="truncate">{i.sale.code}</span>
          </p>
          <p className="text-xs text-muted-foreground">{formatDate(i.createdAt, true)}</p>
        </div>
      ),
    },
    {
      key: 'shop',
      header: 'Shop',
      render: (i) => (
        <div className="min-w-0">
          <p className="truncate text-sm">{i.sale.storefrontName ?? '—'}</p>
          <p className="text-xs text-muted-foreground truncate">{i.sale.branchName}</p>
        </div>
      ),
    },
    {
      key: 'cashier',
      header: 'Cashier',
      className: 'hidden md:table-cell',
      render: (i) => <span className="text-sm">{i.sale.cashierName}</span>,
    },
    {
      key: 'total',
      header: 'Amount',
      className: 'text-right',
      render: (i) => <span className="tabular-nums text-sm font-medium"><Money minor={i.sale.total} /></span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (i) => i.sale.status === 'VOID'
        ? <Badge2 tone="rose">Voided sale</Badge2>
        : i.status === 'PENDING'
          ? <Badge2 tone="amber">Waiting to print</Badge2>
          : (
            <div className="min-w-0">
              <Badge2 tone="green">Printed</Badge2>
              <p className="text-xs text-muted-foreground mt-0.5 truncate">
                {i.printedBy ?? ''}{i.printedAt ? ` · ${formatDate(i.printedAt, true)}` : ''}
              </p>
            </div>
          ),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (i) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="outline" size="sm"
            disabled={printing || !i.sale.receipt || i.sale.status === 'VOID'}
            onClick={() => { void printItems([i]); }}
            title={i.status === 'PENDING' ? `Print ${i.sale.code}` : `Reprint ${i.sale.code}`}
            aria-label={i.status === 'PENDING' ? `Print ${i.sale.code}` : `Reprint ${i.sale.code}`}
          >
            <Printer className="h-4 w-4" />
            <span className="hidden sm:inline ml-1.5">{i.status === 'PENDING' ? 'Print' : 'Reprint'}</span>
          </Button>
          {i.status === 'PENDING' && (
            <Button
              variant="ghost" size="sm"
              disabled={printing}
              onClick={() => { void markPrinted([i.id]).then(load); }}
              title={`Mark ${i.sale.code} as printed without printing`}
              aria-label={`Mark ${i.sale.code} as printed`}
            >
              <Check className="h-4 w-4" />
              <span className="sr-only">Mark printed</span>
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Receipt Print Center"
        description={shopLocked
          ? 'Your shop has no receipt printer of its own — completed sales wait here. When a printer is connected, print them in one batch.'
          : 'One thermal printer for the whole business — shops without their own printer queue every receipt here. Print them in one batch, anytime; shops that later connect a printer can drain their own queue too.'}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {selected.size > 0 && (
              <Button
                variant="outline"
                onClick={() => { void printSelected(); }}
                disabled={printing}
                className="border-navy-300 text-navy-900 hover:bg-navy-50"
              >
                {printing ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Printer className="h-4 w-4 mr-1.5" />}
                Print selected ({selected.size})
              </Button>
            )}
            <Button
              onClick={() => { void printAllPending(); }}
              disabled={printing || (pendingItems.length === 0 && totalPending === 0)}
              className="bg-navy-800 hover:bg-navy-900 text-white"
            >
              {printing ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Printer className="h-4 w-4 mr-1.5" />}
              Print all pending{totalPending > 0 ? ` (${totalPending})` : ''}
            </Button>
          </div>
        )}
      />

      <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <StatCard
          title="Pending receipts" value={totalPending}
          sub={oldestPending ? `oldest ${formatDate(oldestPending.toISOString(), true)}` : 'queue is clear'}
          icon={<ReceiptText className="h-5 w-5" />} tone={totalPending > 0 ? 'gold' : 'green'}
        />
        <StatCard
          title="Shops on central printing" value={pendingByShop.length}
          sub="no printer of their own" icon={<Store className="h-5 w-5" />} tone="navy"
        />
        <StatCard
          title="In view" value={items.length}
          sub={statusFilter === 'PENDING' ? 'waiting to print' : statusFilter === 'PRINTED' ? 'already printed' : 'pending + printed'}
          icon={<Clock3 className="h-5 w-5" />} tone="teal"
        />
        <StatCard
          title="This terminal prints via" value={<span className="text-base leading-tight block mt-0.5">{methodLabel}</span>}
          sub={`${pcfg.paper} mm paper · change in Settings → Devices`}
          icon={<Printer className="h-5 w-5" />} tone="slate"
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v === 'PRINTED' || v === 'ALL' ? v : 'PENDING')}>
          <SelectTrigger className="w-[180px] bg-background" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="PENDING">Waiting to print</SelectItem>
            <SelectItem value="PRINTED">Printed history</SelectItem>
            <SelectItem value="ALL">All</SelectItem>
          </SelectContent>
        </Select>
        {!shopLocked && (
          <Select value={shopFilter || 'all'} onValueChange={(v) => setShopFilter(v === 'all' ? '' : v)}>
            <SelectTrigger className="w-[210px] bg-background" aria-label="Filter by shop"><SelectValue placeholder="All shops" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All shops</SelectItem>
              {storefronts.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {pendingByShop.filter((s) => s.pending > 0).length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Waiting:</span>
            {pendingByShop.filter((s) => s.pending > 0).map((s) => (
              <button
                key={s.id}
                onClick={() => { if (!shopLocked) setShopFilter(s.id); }}
                className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-xs font-medium hover:bg-muted transition-colors"
              >
                {s.name}<span className="rounded-full bg-gold-500/20 text-gold-800 px-1.5 tabular-nums">{s.pending}</span>
              </button>
            ))}
          </div>
        )}
        {printableIn.length > 0 && (
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
            <Checkbox
              checked={allInSelected}
              onCheckedChange={toggleAll}
              disabled={printing}
              aria-label="Select every printable receipt in view"
            />
            {allInSelected ? 'Deselect all' : `Select all ${printableIn.length}`}
          </label>
        )}
        <Button variant="ghost" size="sm" onClick={() => { void load(); }} disabled={loading} className="ml-auto">
          <Loader2 className={`h-4 w-4 mr-1 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={items}
        disablePagination
        loading={loading}
        empty={error
          ? <p className="text-sm text-rose-700 p-4">{error}</p>
          : (
            <EmptyState
              title={statusFilter === 'PENDING' ? 'No receipts waiting' : 'Nothing here'}
              description={statusFilter === 'PENDING'
                ? 'Every queued receipt has been printed. Shops without their own printer will send new receipts here as they sell.'
                : 'Try a different filter — or refresh to pick up the latest receipts.'}
            />
          )}
      />

      <div className="mt-4 flex items-start gap-2 text-xs text-muted-foreground max-w-3xl">
        <Scissors className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />
        <p>
          Tick receipts to print a specific selection — or print everything waiting in one document with dashed cut lines between receipts; cut the roll there after printing.
          Printed receipts stay in the history and can be reprinted anytime. Set a shop&rsquo;s mode in
          <span className="font-medium"> Administration → Storefronts &amp; Shops → Receipt printing</span>.
        </p>
      </div>
    </div>
  );
}
