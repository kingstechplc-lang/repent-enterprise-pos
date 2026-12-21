// Repent Enterprise — ESC/POS thermal printer command builder.
// Developed and Powered by KINGSTECH PLC.
//
// Pure TypeScript, no DOM and no dependencies: runs in the browser (WebUSB /
// device-bridge transports) and on any Node/Bun host. Produces raw byte
// streams understood by ESC/POS thermal printers (Epson TM series, Xprinter,
// Citizen, Goojprt, Rongta, and the vast clone family common in Ghana).
//
// Receipt money uses CP437 so the cedi symbol prints as "GH¢" — the ₵ glyph
// does not exist in any printer code page, ¢ does (byte 0x9B).

// ---------------------------------------------------------------------------
// Code page 437 — the universal thermal-printer default
// ---------------------------------------------------------------------------

import { thermalLogoFor } from './thermal-logo';
import { BRAND_CREDIT, customFooterLines } from '../branding';

const CP437: Record<string, number> = {
  '¢': 0x9b, '₵': 0x9b, '£': 0x9c, '¥': 0x9d,
  'ç': 0x87, 'Ç': 0x80, 'ü': 0x81, 'Ü': 0x9a, 'é': 0x82, 'É': 0x90,
  'â': 0x83, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ê': 0x88, 'ë': 0x89,
  'è': 0x8a, 'ï': 0x8b, 'î': 0x8c, 'ì': 0x8d, 'Ä': 0x8e, 'Å': 0x8f,
  'æ': 0x91, 'Æ': 0x92, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96,
  'ù': 0x97, 'ÿ': 0x98, 'Ö': 0x99, 'á': 0xa0, 'í': 0xa1, 'ó': 0xa2,
  'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, '°': 0xf8, '·': 0xf9,
};

/** Fold characters CP437 cannot represent into close ASCII equivalents. */
const FOLD: Record<string, string> = {
  '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '−': '-',
  '…': '...', '×': 'x', '•': '-', '≥': '>=', '≤': '<=', '™': '(tm)',
  '®': '(r)', '©': '(c)', '⁄': '/', '\u00a0': ' ',
};

/** Encode a JavaScript string as CP437 bytes (with ASCII folding). */
export function toCp437(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code < 0x80) { out.push(code); continue; }
    if (CP437[ch] !== undefined) { out.push(CP437[ch]); continue; }
    const folded = FOLD[ch];
    if (folded !== undefined) { for (const f of folded) out.push(f.charCodeAt(0)); continue; }
    out.push('?'.charCodeAt(0));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Paper geometry
// ---------------------------------------------------------------------------

export type PaperWidth = 58 | 80;

/** Printable columns: 58 mm paper = 384 dots, 80 mm = 576 dots (12-dot font A). */
export function charsForPaper(paper: PaperWidth): number {
  return paper === 58 ? 32 : 48;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

const ESC = 0x1b, GS = 0x1d, LF = 0x0a;

export class EscPos {
  private buf: number[] = [];

  /** ESC @ — initialise printer (clears modes and buffers). */
  init(): this {
    this.buf.push(ESC, 0x40);
    return this;
  }

  /** ESC t 0 — select code page 437. */
  codepage437(): this {
    this.buf.push(ESC, 0x74, 0x00);
    return this;
  }

  /** ESC a — alignment. */
  align(a: 'left' | 'center' | 'right'): this {
    this.buf.push(ESC, 0x61, a === 'left' ? 0 : a === 'center' ? 1 : 2);
    return this;
  }

  /** ESC E — bold on/off. */
  bold(on: boolean): this {
    this.buf.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  /** GS ! — character size. 0 = normal, 1 = double height, 2 = double width, 3 = both. */
  size(kind: 0 | 1 | 2 | 3): this {
    this.buf.push(GS, 0x21, (kind & 2 ? 0x10 : 0) | (kind & 1 ? 0x01 : 0));
    return this;
  }

  /** Write text (no line break). */
  text(s: string): this {
    this.buf.push(...toCp437(s));
    return this;
  }

  /** Write text followed by a line feed. */
  line(s = ''): this {
    this.buf.push(...toCp437(s), LF);
    return this;
  }

  /** Word-wrap text to the given column count and print each line. */
  wrap(s: string, cols: number): this {
    for (const l of wrapText(s, cols)) this.line(l);
    return this;
  }

  /** ESC d — feed n lines. */
  feed(n = 1): this {
    if (n > 0) this.buf.push(ESC, 0x64, Math.min(255, n));
    return this;
  }

  /** A full-width separator made of a repeated character. */
  hr(ch = '-', cols: number = 32): this {
    return this.line(ch.repeat(cols));
  }

  /** Two-column row: label left, value right, padded to the full width. */
  row(left: string, right: string, cols: number): this {
    const space = cols - left.length - right.length;
    if (space >= 1) return this.line(left + ' '.repeat(space) + right);
    this.line(left.slice(0, cols));
    return this.line(' '.repeat(Math.max(0, cols - right.length)) + right);
  }

  /** GS k — CODE128 barcode (printer computes start/stop + check digit). */
  barcodeCode128(data: string, opts: { hri?: 'none' | 'above' | 'below'; height?: number; width?: number } = {}): this {
    const { hri = 'below', height = 60, width = 2 } = opts;
    this.buf.push(GS, 0x68, Math.max(1, Math.min(255, height)));             // GS h — bar height
    this.buf.push(GS, 0x77, Math.max(2, Math.min(6, width)));                // GS w — module width
    this.buf.push(GS, 0x48, hri === 'none' ? 0 : hri === 'above' ? 1 : 2);   // GS H — HRI position
    const payload = `{B${data}`; // {B selects code set B; firmware adds framing.
    const bytes = toCp437(payload);
    this.buf.push(GS, 0x6b, 73, bytes.length & 0xff, ...bytes);              // GS k 73 n d…
    return this;
  }

  /** GS ( k — QR code (model 2). */
  qr(data: string, opts: { size?: number; ec?: 'L' | 'M' | 'Q' | 'H' } = {}): this {
    const { size = 4, ec = 'M' } = opts;
    // Function 165 — model 2.
    this.buf.push(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Function 167 — module size.
    this.buf.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, Math.max(1, Math.min(16, size)));
    // Function 169 — error correction level.
    this.buf.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, { L: 49, M: 50, Q: 51, H: 52 }[ec]);
    // Function 180 — store data (pL pH cover cn fn + payload).
    const payload = toCp437(data);
    const len = payload.length + 2;
    this.buf.push(GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, ...payload);
    // Function 181 — print.
    this.buf.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    return this;
  }

  /** GS v 0 — print a 1-bit raster bitmap (rows top→bottom, MSB first,
      1 = burn). Used for the brand logo at the head of receipts. */
  raster(bm: { width: number; height: number; bytes: Uint8Array }): this {
    const rowBytes = (bm.width + 7) >> 3;
    this.buf.push(GS, 0x76, 0x30, 0x00);
    this.buf.push(rowBytes & 0xff, (rowBytes >> 8) & 0xff);
    this.buf.push(bm.height & 0xff, (bm.height >> 8) & 0xff);
    for (let i = 0; i < bm.bytes.length; i++) this.buf.push(bm.bytes[i]);
    return this;
  }

  /** GS V — paper cut (partial when the printer supports it). */
  cut(): this {
    this.feed(3);
    this.buf.push(GS, 0x56, 0x42, 0x00);
    return this;
  }

  /** ESC p — kick the cash drawer (pin 2, via the printer's RJ11 socket). */
  drawerKick(): this {
    this.buf.push(ESC, 0x70, 0x00, 25, 250);
    return this;
  }

  bytes(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** Greedy word-wrap to a column count, preserving empty lines. */
export function wrapText(text: string, cols: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (paragraph === '') { out.push(''); continue; }
    let current = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (current === '') current = word.slice(0, cols);
      else if (current.length + 1 + word.length <= cols) current += ' ' + word;
      else { out.push(current); current = word.slice(0, cols); }
      while (current.length > cols) { out.push(current.slice(0, cols)); current = current.slice(cols); }
    }
    out.push(current);
  }
  return out;
}

/** Money formatted for raw receipts: "GH₵ 1,234.50" → "GH¢ 1,234.50" (CP437-safe). */
export function receiptMoney(minor: number | null | undefined, symbol = 'GH₵'): string {
  const v = Math.round(minor ?? 0);
  const neg = v < 0;
  const abs = Math.abs(v);
  const s = (abs / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym = symbol === 'GH₵' ? 'GH¢' : symbol;
  return `${neg ? '-' : ''}${sym} ${s}`;
}

// ---------------------------------------------------------------------------
// Receipt document
// ---------------------------------------------------------------------------

/** Everything the raw receipt needs; POS ReceiptData satisfies this structurally. */
export interface ReceiptPrintData {
  id: string;
  code: string;
  createdAt: string | number | Date;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  changeDue: number;
  pointsEarned: number;
  note: string | null;
  lines: { productName: string; sku?: string; qty: number; unitPrice: number; discount: number; lineTotal: number }[];
  payments: { method: string; amount: number; tendered?: number | null; reference: string | null; gatewayPaymentId?: string | null }[];
  branch: { name: string; address?: string | null; phone?: string | null };
  storefront?: { name: string } | null;
  user: { name: string };
  customer?: { name: string } | null;
  invoice?: { number: string; total: number; dueDate?: string | Date | null } | null; // Task 61 — the credit receivable on this sale
  org: { name: string; receiptFooter: string | null; taxInclusive?: boolean };
}

export interface ReceiptOptions {
  paper: PaperWidth;
  currencySymbol?: string;
  autoCut?: boolean;
  kickDrawer?: boolean;
}

/** Build a complete thermal receipt byte stream. */
export function buildReceiptBytes(sale: ReceiptPrintData, opts: ReceiptOptions): Uint8Array {
  const cols = charsForPaper(opts.paper);
  const bare = (m: number | null | undefined) => receiptMoney(m, opts.currencySymbol).replace(/^[^0-9-]+ /, '');
  const money = (m: number | null | undefined) => receiptMoney(m, opts.currencySymbol);
  const e = new EscPos()
    .init()
    .codepage437()
    // Official logo (raster) at the head of every thermal receipt.
    .raster(thermalLogoFor(opts.paper))
    .feed(2)
    .align('center')
    .bold(true).size(1).line(sale.org.name).size(0).bold(false)
    .line(sale.storefront ? `${sale.storefront.name} - ${sale.branch.name}` : sale.branch.name);
  if (sale.branch.address) e.line(sale.branch.address);
  if (sale.branch.phone) e.line(`Tel: ${sale.branch.phone}`);
  e.align('left').line(`Receipt: ${sale.code}`)
    .line(`Date: ${new Date(sale.createdAt).toLocaleString('en-GB')}`)
    .line(`Cashier: ${sale.user.name}`);
  if (sale.customer) e.line(`Customer: ${sale.customer.name}`);
  e.hr('=', cols);

  for (const l of sale.lines) {
    e.wrap(l.productName, cols);
    if (l.sku) e.align('left').line(`  ${l.sku}`);
    const detail = `  ${l.qty} x ${bare(l.unitPrice)}` + (l.discount > 0 ? ` - ${bare(l.discount)}` : '');
    e.row(detail, bare(l.lineTotal), cols);
  }

  e.hr('=', cols);
  e.row('Subtotal', bare(sale.subtotal), cols);
  if (sale.discountTotal > 0) e.row('Discounts', `-${bare(sale.discountTotal)}`, cols);
  if (sale.taxTotal > 0) e.row(sale.org.taxInclusive ? 'Tax (incl.)' : 'Tax', bare(sale.taxTotal), cols);

  const totalValue = money(sale.total);
  if ('TOTAL'.length + 1 + totalValue.length <= cols) {
    e.bold(true).row('TOTAL', totalValue, cols).bold(false);
  } else {
    e.bold(true).line('TOTAL').line(totalValue).bold(false);
  }

  for (const p of sale.payments) {
    const method = p.method === 'MOMO' ? 'Mobile Money' : p.method === 'CREDIT' ? `Credit${sale.invoice ? ` (${sale.invoice.number})` : ''}` : p.method[0] + p.method.slice(1).toLowerCase();
    // Cash over-tendered (e.g. GH₵ 400 handed over for a GH₵ 395 sale):
    // print what the customer GAVE, not the allocated total — the CHANGE row
    // below then explains the difference.
    const over = p.method === 'CASH' && p.tendered != null && p.tendered > p.amount;
    // Gateway-verified payments are labelled Paystack so they can never be
    // confused with manually-recorded MoMo/card transfers.
    const gatewayTag = p.gatewayPaymentId ? ' - Paystack OK' : '';
    if (over) {
      e.row('Cash tendered', bare(p.tendered), cols);
    } else {
      e.row(method + gatewayTag + (p.reference ? ` (${p.reference})` : ''), bare(p.amount), cols);
    }
  }
  if (sale.changeDue > 0) e.bold(true).row('CHANGE', bare(sale.changeDue), cols).bold(false);
  // Task 61 — the credit balance owed for this sale (its invoice + due date):
  // the customer leaves with the goods AND the repayment contract in hand.
  if (sale.invoice) {
    e.bold(true).row('BALANCE DUE', bare(sale.invoice.total), cols).bold(false);
    if (sale.invoice.dueDate) {
      const due = new Date(sale.invoice.dueDate);
      if (!Number.isNaN(due.getTime())) {
        e.row('Repay by', due.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), cols);
      }
    }
  }
  if (sale.pointsEarned > 0) e.row('Loyalty earned', `${sale.pointsEarned} pts`, cols);

  e.hr('=', cols);
  e.align('center').wrap('Thank you for shopping with us!', cols);
  // Custom message lines (credit deduped out), then the PERMANENT credit —
  // owner directive: it is always on every receipt and cannot be removed.
  for (const l of customFooterLines(sale.org.receiptFooter)) e.align('center').wrap(l, cols);
  e.align('center').wrap(BRAND_CREDIT, cols).align('left');
  e.feed(1);

  // Scannable proof: a barcode of the receipt code (returns / lookup) plus a
  // QR carrying the same, for shops whose handhelds read QR natively.
  e.align('center').barcodeCode128(sale.code.replace(/[^A-Za-z0-9-]/g, ''));
  e.feed(1);

  if (opts.kickDrawer) e.drawerKick();
  if (opts.autoCut) e.cut();
  else e.feed(4);
  return e.bytes();
}

// ---------------------------------------------------------------------------
// Product label
// ---------------------------------------------------------------------------

export interface LabelPrintData {
  name: string;
  sku: string;
  barcode: string | null;
  priceMinor: number | null;
  unit?: string | null;
  extra?: string | null; // e.g. the store name printed above shelf labels
}

export interface LabelOptions {
  paper: PaperWidth;
  currencySymbol?: string;
  withQr?: boolean;
  withPrice?: boolean;
  autoCut?: boolean;
}

/** Build thermal shelf labels: one full label per copy. */
export function buildLabelBytes(label: LabelPrintData, copies: number, opts: LabelOptions): Uint8Array {
  const cols = charsForPaper(opts.paper);
  const code = (label.barcode || label.sku || '').trim();
  const e = new EscPos().init().codepage437();
  for (let i = 0; i < Math.max(1, copies); i++) {
    if (label.extra) e.align('center').line(label.extra);
    e.align('center').bold(true).wrap(label.name.toUpperCase(), cols).bold(false);
    if (opts.withPrice !== false && label.priceMinor != null) {
      e.size(1).line(receiptMoney(label.priceMinor, opts.currencySymbol)).size(0);
    }
    if (code) e.barcodeCode128(code, { height: 50 });
    if (opts.withQr !== false && code) {
      e.feed(1);
      e.qr(code, { size: opts.paper === 58 ? 3 : 4 });
    }
    e.feed(2);
    if (opts.autoCut !== false) e.cut(); else e.feed(2);
  }
  return e.bytes();
}

// ---------------------------------------------------------------------------
// Device test slip
// ---------------------------------------------------------------------------

export interface TestSlipOptions {
  paper: PaperWidth;
  method: string; // 'Browser print' | 'USB (WebUSB)' | 'Local bridge'
  deviceHint?: string;
  autoCut?: boolean;
}

/** A compact self-describing test slip exercising every peripheral feature. */
export function buildTestSlipBytes(opts: TestSlipOptions): Uint8Array {
  const cols = charsForPaper(opts.paper);
  const e = new EscPos()
    .init()
    .codepage437()
    .raster(thermalLogoFor(opts.paper))
    .feed(2)
    .align('center')
    .bold(true).size(1).line('DEVICE TEST').size(0).bold(false)
    .line(new Date().toLocaleString('en-GB'))
    .hr('=', cols)
    .align('left')
    .row('Printer path', opts.method, cols)
    .row('Paper', `${opts.paper} mm (${cols} columns)`, cols)
    .row('Device', (opts.deviceHint || 'default').slice(0, Math.max(1, cols - 8)), cols)
    .hr('=', cols)
    .align('center').bold(true).line('If you can read this,').line('printing works.').bold(false)
    .feed(1);
  e.barcodeCode128('TEST-1234');
  e.feed(1);
  e.qr('REPENT-ENTERPRISE-TEST');
  e.feed(1);
  e.align('left').line('Scan either code with your barcode');
  e.line('scanner to test the scanner too.');
  e.feed(1).align('center').wrap(BRAND_CREDIT, cols).align('left');
  if (opts.autoCut !== false) e.cut(); else e.feed(4);
  return e.bytes();
}

// ---------------------------------------------------------------------------
// Byte utilities
// ---------------------------------------------------------------------------

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Human-readable hex dump for diagnostics (first N bytes). */
export function hexDump(bytes: Uint8Array, max = 96): string {
  return Array.from(bytes.subarray(0, max)).map((b) => b.toString(16).padStart(2, '0')).join(' ');
}
