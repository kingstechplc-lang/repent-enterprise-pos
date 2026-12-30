// Repent Enterprise — server-side PDF receipt (Task 81): the attachment the
// SALES_RECEIPT email carries. Developed and Powered by KINGSTECH PLC.
//
// Same vector engine as the official Products & Inventory Sheet (jsPDF, pt
// units) but sized to the 80 mm thermal width the shop's receipts use, so the
// emailed PDF is instantly familiar: org masthead, gold rule, basket lines,
// totals, payments, footer credit. Rendered twice — a scratch pass measures
// the final height so the page is exactly as tall as the content.
import { db } from '@/lib/db';

const NAVY: [number, number, number] = [15, 36, 71];
const GOLD: [number, number, number] = [217, 196, 106];
const INK: [number, number, number] = [32, 38, 48];
const FAINT: [number, number, number] = [122, 130, 142];

/** 80 mm thermal width in points (80mm × 72/25.4). */
const W = 226.77;
const M = 10;

export type ReceiptPdfSale = {
  id: string;
  code: string;
  createdAt: Date;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  paidTotal: number;
  changeDue: number;
  note?: string | null;
  lines: { productName: string; qty: number; unitPrice: number; lineTotal: number }[];
  payments: { method: string; amount: number }[];
  org: { name: string; address?: string | null; phone?: string | null; receiptFooter?: string | null; currencySymbol?: string };
  branchName?: string | null;
  customerName?: string | null;
  cashierName?: string | null;
};

function money(minor: number | null | undefined, symbol: string): string {
  const v = Math.round(Number(minor ?? 0));
  return `${symbol} ${(v / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type Draw = { doc: import('jspdf').jsPDF; y: number };

function rule(d: Draw, y: number) {
  d.doc.setDrawColor(GOLD[0], GOLD[1], GOLD[2]);
  d.doc.setLineWidth(0.5);
  d.doc.line(M, y, W - M, y);
}

function row(d: Draw, left: string, right: string, opts: { bold?: boolean; size?: number; color?: [number, number, number]; gap?: number } = {}) {
  const size = opts.size ?? 8;
  d.doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
  d.doc.setFontSize(size);
  d.doc.setTextColor(...(opts.color ?? INK));
  d.doc.text(left, M, d.y);
  d.doc.text(right, W - M, d.y, { align: 'right' });
  d.y += (opts.gap ?? size + 2);
}

function center(d: Draw, text: string, size: number, style: 'normal' | 'bold', color: [number, number, number], gap: number) {
  d.doc.setFont('helvetica', style);
  d.doc.setFontSize(size);
  d.doc.setTextColor(color[0], color[1], color[2]);
  d.doc.text(text, W / 2, d.y, { align: 'center' });
  d.y += gap;
}

/** Draws the full receipt; returns the final cursor (used to size the page). */
function drawReceipt(sale: ReceiptPdfSale, doc: import('jspdf').jsPDF, symbol: string): number {
  const d: Draw = { doc, y: M + 8 };

  center(d, sale.org.name.toUpperCase(), 12, 'bold', NAVY, 13);
  if (sale.org.address) center(d, sale.org.address, 7.5, 'normal', FAINT, 9);
  if (sale.org.phone) center(d, `Tel: ${sale.org.phone}`, 7.5, 'normal', FAINT, 9);
  if (sale.branchName) center(d, sale.branchName, 8, 'bold', INK, 10);

  rule(d, d.y + 1);
  d.y += 8;

  center(d, `RECEIPT — ${sale.code}`, 9.5, 'bold', NAVY, 10);
  const dateStr = sale.createdAt.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  });
  center(d, `${dateStr} (Ghana time)${sale.cashierName ? ` — served by ${sale.cashierName}` : ''}`, 7, 'normal', FAINT, 9);
  if (sale.customerName) center(d, `Customer: ${sale.customerName}`, 7.5, 'normal', INK, 9);

  rule(d, d.y + 1);
  d.y += 8;

  const innerW = W - 2 * M;
  for (const l of sale.lines.slice(0, 60)) {
    const wrapped = doc.splitTextToSize(String(l.productName ?? '').slice(0, 80), innerW - 46).slice(0, 2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(INK[0], INK[1], INK[2]);
    doc.text(wrapped, M, d.y);
    const rightX = W - M;
    doc.setFont('helvetica', 'normal');
    doc.text(`${l.qty} × ${money(l.unitPrice, symbol)}`, rightX, d.y, { align: 'right' });
    d.y += wrapped.length * 9;
    doc.setFont('helvetica', 'bold');
    doc.text(money(l.lineTotal, symbol), rightX, d.y - 3, { align: 'right' });
    d.y += 4;
  }

  rule(d, d.y + 2);
  d.y += 9;

  row(d, 'Subtotal', money(sale.subtotal, symbol), {});
  if (sale.discountTotal > 0) row(d, 'Discount', `-${money(sale.discountTotal, symbol)}`, { color: FAINT });
  if (sale.taxTotal > 0) row(d, 'Tax', money(sale.taxTotal, symbol), {});
  row(d, 'TOTAL', money(sale.total, symbol), { bold: true, size: 10.5, gap: 14 });
  for (const p of sale.payments.slice(0, 6)) row(d, `Paid (${p.method})`, money(p.amount, symbol), { size: 7.5, color: FAINT });
  if (sale.changeDue > 0) row(d, 'Change', money(sale.changeDue, symbol), { size: 7.5, color: FAINT });

  rule(d, d.y + 2);
  d.y += 10;

  if (sale.note) {
    const wrapped = doc.splitTextToSize(`Note: ${String(sale.note).slice(0, 160)}`, innerW).slice(0, 2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(FAINT[0], FAINT[1], FAINT[2]);
    doc.text(wrapped, M, d.y);
    d.y += wrapped.length * 8 + 4;
  }
  if (sale.org.receiptFooter) {
    const wrapped = doc.splitTextToSize(String(sale.org.receiptFooter).slice(0, 200), innerW).slice(0, 3);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(INK[0], INK[1], INK[2]);
    doc.text(wrapped, M, d.y);
    d.y += wrapped.length * 8 + 6;
  }

  center(d, 'Thank you for shopping with us!', 7.5, 'bold', NAVY, 8);
  center(d, 'Developed and Powered by KINGSTECH PLC', 6.5, 'normal', FAINT, 6);

  return d.y + M;
}

/**
 * Builds the receipt PDF for a committed sale. Returns null when the sale
 * does not exist (nothing to attach — the email still sends without it).
 */
export async function buildSaleReceiptPdf(saleId: string): Promise<Buffer | null> {
  const sale = await db.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true, code: true, createdAt: true, subtotal: true, discountTotal: true, taxTotal: true,
      total: true, paidTotal: true, changeDue: true, note: true,
      lines: { select: { productName: true, qty: true, unitPrice: true, lineTotal: true } },
      payments: { select: { method: true, amount: true } },
      branch: { select: { name: true } },
      customer: { select: { name: true } },
      user: { select: { name: true } },
      org: { select: { name: true, address: true, phone: true, receiptFooter: true, currencySymbol: true } },
    },
  });
  if (!sale) return null;

  const symbol = sale.org.currencySymbol || 'GH₵';
  const payload: ReceiptPdfSale = {
    ...sale,
    branchName: sale.branch?.name ?? null,
    customerName: sale.customer?.name ?? null,
    cashierName: sale.user?.name ?? null,
  };

  const { jsPDF } = await import('jspdf');
  // Scratch pass measures the content height; the real page is sized to it.
  const probe = new jsPDF({ unit: 'pt', format: [W, 400], compress: true });
  const height = Math.max(200, Math.min(1400, Math.ceil(drawReceipt(payload, probe, symbol))));
  const doc = new jsPDF({ unit: 'pt', format: [W, height], compress: true });
  drawReceipt(payload, doc, symbol);
  return Buffer.from(doc.output('arraybuffer'));
}
