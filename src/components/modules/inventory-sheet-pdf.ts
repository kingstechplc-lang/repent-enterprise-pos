// Repent Enterprise — Official Products & Inventory Sheet PDF (Task 80).
// Developed and Powered by KINGSTECH PLC.
//
// A branded, print-ready A4 document the proprietor can hand to anyone:
// the full active catalogue with quantities on hand, grouped by category,
// with summary KPIs, a certification & sign-off block, the organization
// emblem + full logo lockup, a subtle gold watermark — and the permanent
// KINGSTECH PLC credit on every page.
//
// Vector-drawn with jsPDF on purpose (same philosophy as reports-pdf.ts,
// Task 59): stays crisp at any zoom, never depends on the viewer's theme,
// and money renders as "GHS 1,467.30" (WinAnsi-safe) instead of a garbled
// cedi glyph. jsPDF is lazily imported, so the module costs nothing until
// a sheet is actually generated. Runs in the browser AND in Node/bun
// (the specimen generator reuses this exact code path).

// ============================== types ========================================

export type SheetVariantRow = {
  id: string;
  sku: string;
  /** Human label from the variant attributes (e.g. "Size: 3 · Colour: Blue"). */
  label: string | null;
  priceOverride: number | null;
  onHand: number;
};

export type SheetProductRow = {
  id: string;
  sku: string;
  name: string;
  brand: string | null;
  unit: string;
  retailPrice: number;
  reorderLevel: number;
  trackStock: boolean;
  /** Sub-category name (null when the product sits directly on a top category). */
  subcategory: string | null;
  /** Units on hand within the sheet scope; null when stock is not tracked. */
  onHand: number | null;
  variants: SheetVariantRow[];
};

export type SheetGroup = {
  category: string;
  products: SheetProductRow[];
};

export type InventorySheetData = {
  org: {
    name: string;
    legalName: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    currency: string;
    currencySymbol: string;
  };
  scope: { label: string };
  reference: string;
  generatedAt: string; // ISO
  inStockOnly: boolean;
  groups: SheetGroup[];
  summary: {
    products: number;
    units: number;
    value: number; // minor units, retail
    categories: number;
    inStock: number;
    lowStock: number;
    outOfStock: number;
    variants: number;
  };
};

export type SheetLogos = {
  emblem: string | null;
  lockup: string | null;
  watermark: string | null;
};

type Doc = import('jspdf').jsPDF;

// ============================== palette & text ==============================

const NAVY = [15, 29, 58];
const NAVY_HEAD = [21, 42, 76];
const GOLD = [201, 152, 31];
const GOLD_L = [227, 195, 92];
const INK = [31, 41, 55];
const MUTED = [107, 114, 128];
const FAINT = [148, 156, 170];
const LINE = [226, 232, 240];
const PANEL = [247, 250, 253];
const FOOT_BG = [242, 245, 251];
const GREEN_D = [6, 95, 70];
const AMBER_D = [146, 64, 14];
const ROSE_D = [159, 18, 57];

/** jsPDF's built-in fonts are WinAnsi-only: the cedi sign (\u20B5) would
 *  render as a wrong glyph. Money is therefore always written with the ISO
 *  code ("GHS 1,467.30") and the odd math symbol is mapped to ASCII. */
const PDF_TEXT_MAP: Record<string, string> = { '₵': 'S', '≤': '<=', '≥': '>=' };
function safePdfText(s: string): string {
  return s.replace(/[₵≤≥]/g, (ch) => PDF_TEXT_MAP[ch] ?? ch);
}

const fmtMoney = (minor: number) =>
  `GHS ${(minor / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtInt = (n: number) => Math.round(n).toLocaleString('en-GH');

function truncPdf(doc: Doc, s: string, maxW: number): string {
  let t = s;
  while (t.length > 1 && doc.getTextWidth(t) > maxW) t = t.slice(0, -2);
  return t === s ? t : `${t}…`;
}

function fitText(doc: Doc, s: string, maxW: number, size: number, minSize: number): { text: string; size: number } {
  doc.setFontSize(size);
  let t = s;
  while (size > minSize && doc.getTextWidth(t) > maxW) {
    size -= 0.5;
    doc.setFontSize(size);
  }
  if (doc.getTextWidth(t) <= maxW) return { text: t, size };
  return { text: `${truncPdf(doc, t, maxW - doc.getTextWidth('…'))}…`, size };
}

// ============================== stamps & time ===============================

const ACCRA = 'Africa/Accra';

/** Document reference for a sheet, e.g. INS-20261230-1432 (Africa/Accra). */
export function sheetReference(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ACCRA, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now).reduce<Record<string, string>>((acc, p) => {
    if (p.type !== 'literal') acc[p.type] = p.value;
    return acc;
  }, {});
  const d = `${parts.year}${parts.month}${parts.day}`;
  const t = `${parts.hour}${parts.minute}`;
  return `INS-${d}-${t}`;
}

/** "30 Dec 2026, 14:32 GMT" — Ghana's official time zone is GMT. */
export function accraStamp(value: string | Date): string {
  const s = new Date(value).toLocaleString('en-GB', {
    timeZone: ACCRA, day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  return `${s} GMT`;
}

function accraDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('en-CA', { timeZone: ACCRA });
}

/** e.g. "Repent-Enterprise-Products-Inventory-Sheet-2026-12-30.pdf" */
export function sheetFilename(orgName: string, generatedAt: string | Date): string {
  const base = orgName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'Repent-Enterprise';
  return `${base}-Products-Inventory-Sheet-${accraDate(generatedAt)}.pdf`;
}

/** Fetch a brand asset as a data URL in the browser (never throws — a
 *  missing logo must never block a sheet). Returns null outside browsers. */
export async function fetchSheetLogo(path: string): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : null);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

// ============================== stock status ================================

type Stock = 'IN' | 'LOW' | 'OUT' | 'UNTRACKED';

function stockOf(p: SheetProductRow): Stock {
  if (!p.trackStock) return 'UNTRACKED';
  if ((p.onHand ?? 0) <= 0) return 'OUT';
  if (p.reorderLevel > 0 && (p.onHand ?? 0) <= p.reorderLevel) return 'LOW';
  return 'IN';
}

const STOCK_TEXT: Record<Stock, string> = { IN: 'In stock', LOW: 'Low stock', OUT: 'Out of stock', UNTRACKED: '—' };
const STOCK_COLOR: Record<Stock, number[]> = { IN: GREEN_D, LOW: AMBER_D, OUT: ROSE_D, UNTRACKED: MUTED };

// ============================== the builder =================================

export async function buildInventorySheetPdf(data: InventorySheetData, logos: SheetLogos): Promise<Doc> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });

  // WinAnsi-safe text for EVERY draw call (autoTable draws cells through
  // doc.text too, so table content is covered as well) — same trick as
  // reports-pdf.ts.
  const rawText = doc.text.bind(doc);
  (doc as unknown as { text: typeof rawText }).text = ((s: string | string[], x: number, y: number, options?: unknown) =>
    rawText(typeof s === 'string' ? safePdfText(s) : s.map(safePdfText), x, y, options as never)) as typeof rawText;

  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const CW = W - M * 2;
  const org = data.org;
  const orgName = org.legalName || org.name;
  const stamp = accraStamp(data.generatedAt);
  const s = data.summary;

  // ---- page underlay: gold watermark + continuation strip on later pages.
  //  Drawn BEFORE the page's content so the watermark always sits beneath.
  const stamped = new Set<number>();
  const stampUnderlay = (page: number) => {
    if (stamped.has(page)) return;
    stamped.add(page);
    const GState = (doc as unknown as { GState?: new (o: { opacity: number }) => unknown }).GState;
    if (logos.watermark && GState) {
      try {
        doc.saveGraphicsState?.();
        doc.setGState?.(new GState({ opacity: 0.07 }) as never);
        const w = 440;
        const h = w * (330 / 568);
        doc.addImage(logos.watermark, 'PNG', (W - w) / 2, (H - h) / 2, w, h);
        doc.restoreGraphicsState?.();
      } catch {
        /* a watermark must never block the sheet */
      }
    }
    if (page > 1) {
      doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
      doc.rect(0, 0, W, 24, 'F');
      doc.setFillColor(GOLD[0], GOLD[1], GOLD[2]);
      doc.rect(0, 24, W, 1.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      doc.text('PRODUCTS & INVENTORY SHEET', M, 15.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(GOLD_L[0], GOLD_L[1], GOLD_L[2]);
      doc.text(truncPdf(doc, `${data.reference} · ${orgName}`, CW - 180), W - M, 15.5, { align: 'right' });
    }
  };

  stampUnderlay(1);

  // ------------------------------ brand band --------------------------------
  doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.rect(0, 0, W, 88, 'F');
  doc.setFillColor(GOLD[0], GOLD[1], GOLD[2]);
  doc.rect(0, 86, W, 2.5, 'F');

  let textX = M;
  if (logos.emblem) {
    try {
      // White chip + the 640px emblem (568×330) — crisp in print.
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(M, 13, 84, 62, 6, 6, 'F');
      const eh = 46;
      const ew = Math.round(eh * (568 / 330));
      doc.addImage(logos.emblem, 'PNG', M + (84 - ew) / 2, 13 + (62 - eh) / 2, ew, eh);
      textX = M + 96;
    } catch {
      textX = M; // a bad logo must never block the sheet
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  const fittedOrg = fitText(doc, orgName, W - textX - M - 210, 16, 11);
  doc.setFontSize(fittedOrg.size);
  doc.text(fittedOrg.text, textX, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  const contact = [org.address, org.phone ? `Tel: ${org.phone}` : null, org.email].filter(Boolean).join('   ·   ');
  if (contact) {
    doc.setTextColor(199, 210, 232);
    doc.text(truncPdf(doc, contact, W - textX - M - 210), textX, 53);
  }

  doc.setTextColor(GOLD_L[0], GOLD_L[1], GOLD_L[2]);
  doc.setFont('helvetica', 'bold');
  const fittedTitle = fitText(doc, 'PRODUCTS & INVENTORY SHEET', 210, 11, 8);
  doc.setFontSize(fittedTitle.size);
  doc.text(fittedTitle.text, W - M, 32, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(255, 255, 255);
  doc.text(`Ref ${data.reference}`, W - M, 49, { align: 'right' });
  doc.text(truncPdf(doc, `${stamp}`, 210), W - M, 62, { align: 'right' });
  doc.setTextColor(199, 210, 232);
  doc.text(truncPdf(doc, data.scope.label, 210), W - M, 74, { align: 'right' });

  // ------------------------------ meta panel --------------------------------
  let y = 108;
  doc.setFillColor(PANEL[0], PANEL[1], PANEL[2]);
  doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
  doc.setLineWidth(0.5);
  doc.roundedRect(M, y, CW, 58, 4, 4, 'FD');
  const colW = CW / 3;
  for (let c = 1; c <= 2; c++) {
    doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
    doc.line(M + c * colW, y + 8, M + c * colW, y + 50);
  }
  // Two stacked lines per cell, exactly like the KPI cards: gold marker +
  // small-caps heading on the first baseline, value clear below it on its own
  // baseline. (Reported in production: the first cut drew the value only
  // 2.5pt under the heading — 8.2pt glyphs struck straight through labels
  // like "PREPARED FOR" — so the separation is now measured, not eyeballed:
  // label cap band ends at by-11, value caps start at by-5.9 → 5.1pt clear.)
  const metaPair = (col: number, row: number, label: string, value: string) => {
    const x = M + col * colW + 14;
    const by = y + (row === 0 ? 23 : 44);
    doc.setFillColor(GOLD[0], GOLD[1], GOLD[2]);
    doc.rect(x, by - 14.6, 3, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(FAINT[0], FAINT[1], FAINT[2]);
    doc.text(label.toUpperCase(), x + 7, by - 11);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(truncPdf(doc, value, colW - 26), x, by);
  };
  metaPair(0, 0, 'Prepared for', 'The Proprietor');
  metaPair(1, 0, 'Document ref', data.reference);
  metaPair(2, 0, 'Generated', stamp);
  metaPair(0, 1, 'Scope', data.scope.label);
  metaPair(1, 1, 'Currency', `Ghana Cedi (GHS)`);
  metaPair(2, 1, 'Catalogue', `${fmtInt(s.products)} products · ${s.categories} categories`);
  y += 58 + 20;

  // ------------------------------ at a glance -------------------------------
  const sectionHead = (label: string, right?: string) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(label.toUpperCase(), M, y + 8);
    doc.setFillColor(GOLD[0], GOLD[1], GOLD[2]);
    doc.rect(M, y + 12.5, 38, 1.4, 'F');
    if (right) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      doc.text(truncPdf(doc, right, CW - doc.getTextWidth(label.toUpperCase()) - 120), W - M, y + 8, { align: 'right' });
    }
    y += 26;
  };

  sectionHead('At a glance');
  const kpis: { title: string; value: string; sub: string }[] = [
    { title: 'Products listed', value: fmtInt(s.products), sub: `across ${s.categories} categories` },
    { title: 'Units on hand', value: fmtInt(s.units), sub: 'total units in stock' },
    { title: 'Stock value (retail)', value: fmtMoney(s.value), sub: 'line value at current prices' },
    { title: 'In stock', value: fmtInt(s.inStock), sub: 'available to sell now' },
    { title: 'Low stock', value: fmtInt(s.lowStock), sub: 'at or below reorder level' },
    { title: 'Out of stock', value: fmtInt(s.outOfStock), sub: 'awaiting restock' },
  ];
  const gap = 6;
  const bw = (CW - gap * 2) / 3;
  const bh = 46;
  kpis.forEach((k, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = M + col * (bw + gap);
    const by = y + row * (bh + gap);
    doc.setFillColor(PANEL[0], PANEL[1], PANEL[2]);
    doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
    doc.setLineWidth(0.5);
    doc.roundedRect(x, by, bw, bh, 4, 4, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    doc.text(k.title.toUpperCase(), x + 8, by + 13);
    const fitted = fitText(doc, k.value, bw - 16, 12.5, 8);
    doc.setFontSize(fitted.size);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(fitted.text, x + 8, by + 30);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(FAINT[0], FAINT[1], FAINT[2]);
    doc.text(truncPdf(doc, k.sub, bw - 16), x + 8, by + 40);
  });
  y += bh * 2 + gap + 20;

  // ------------------------------ product register --------------------------
  sectionHead(
    'Product register — grouped by category',
    data.inStockOnly ? 'In-stock items only · prices in Ghana Cedi (GHS)' : 'Prices in Ghana Cedi (GHS) · generated from live inventory',
  );
  y += 4;

  const ensureSpace = (needed: number) => {
    if (y + needed > H - 54) {
      doc.addPage();
      stampUnderlay(doc.getCurrentPageInfo().pageNumber);
      y = 56;
    }
  };

  const COLS = ['NO.', 'PRODUCT', 'SKU', 'CATEGORY', 'UNIT PRICE', 'ON HAND', 'LINE VALUE', 'STATUS'];
  // Measured against real catalogue strings (jsPDF getTextWidth): NO 20 /
  // PRODUCT 122 (longest seed name 119pt — the very longest names wrap
  // gracefully) / SKU 66 ("BABY-BOTTLE-250" is 57.3pt at 6.6 — codes never
  // split mid-string) / CATEGORY 72 (font 6.4) / PRICE 62 / ON HAND 44 /
  // VALUE 72 / STATUS 57 ("Out of stock" is 37.2pt bold at 6.4).
  const colStyles: Record<number, import('jspdf-autotable').Styles> = {
    0: { cellWidth: 20, halign: 'center', fontSize: 6.5, textColor: MUTED },
    1: { cellWidth: 122 },
    2: { cellWidth: 66, fontSize: 6.6, textColor: MUTED },
    3: { cellWidth: 72, fontSize: 6.4, textColor: MUTED },
    4: { cellWidth: 62, halign: 'right' },
    5: { cellWidth: 44, halign: 'right', fontStyle: 'bold' },
    6: { cellWidth: 72, halign: 'right' },
    7: { cellWidth: CW - 20 - 122 - 66 - 72 - 62 - 44 - 72, halign: 'center', fontSize: 6.4, fontStyle: 'bold' },
  };

  const groups = data.groups.filter((g) => g.products.length > 0);
  if (groups.length === 0) {
    ensureSpace(70);
    doc.setFillColor(PANEL[0], PANEL[1], PANEL[2]);
    doc.roundedRect(M, y, CW, 52, 4, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    doc.text('No products match this sheet scope.', M + 14, y + 24);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Adjust the filters and generate the sheet again — the catalogue may be empty or inactive.', M + 14, y + 38);
    y += 52 + 18;
  }

  let idx = 0;
  const grand = { products: 0, units: 0, value: 0 };

  for (const g of groups) {
    // Category header must stay with at least its first table rows.
    ensureSpace(130);

    const gUnits = g.products.reduce((t, p) => t + (p.onHand ?? 0), 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(truncPdf(doc, g.category.toUpperCase(), CW - 170), M, y + 7);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    doc.text(`${g.products.length} product${g.products.length === 1 ? '' : 's'} · ${fmtInt(gUnits)} units`, W - M, y + 7, { align: 'right' });
    doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
    doc.setLineWidth(0.6);
    doc.line(M, y + 11, W - M, y + 11);
    y += 16;

    const body: { content: string; styles?: Partial<import('jspdf-autotable').Styles> }[][] = [];
    const variantStyle: Partial<import('jspdf-autotable').Styles> = { fontSize: 6.4, textColor: MUTED, fontStyle: 'italic' };
    for (const p of g.products) {
      idx += 1;
      grand.products += 1;
      grand.units += p.onHand ?? 0;
      grand.value += (p.onHand ?? 0) * p.retailPrice;
      const st = stockOf(p);
      const row: { content: string; styles?: Partial<import('jspdf-autotable').Styles> }[] = [
        { content: String(idx), styles: { halign: 'center' } },
        { content: p.name },
        { content: p.sku },
        { content: p.subcategory ?? '—' },
        { content: fmtMoney(p.retailPrice), styles: { halign: 'right' } },
        { content: p.onHand == null ? '—' : fmtInt(p.onHand), styles: { halign: 'right', fontStyle: 'bold' } },
        { content: p.onHand == null ? '—' : fmtMoney(p.onHand * p.retailPrice), styles: { halign: 'right' } },
        { content: STOCK_TEXT[st], styles: { textColor: STOCK_COLOR[st] } },
      ];
      body.push(row);
      for (const v of p.variants) {
        const label = v.label ? `– ${v.label}` : '– Variant';
        body.push([
          { content: '', styles: variantStyle },
          { content: label, styles: variantStyle },
          { content: v.sku, styles: variantStyle },
          { content: '', styles: variantStyle },
          { content: v.priceOverride != null && v.priceOverride !== p.retailPrice ? fmtMoney(v.priceOverride) : '', styles: { ...variantStyle, halign: 'right' } },
          { content: fmtInt(v.onHand), styles: { ...variantStyle, halign: 'right' } },
          { content: '', styles: variantStyle },
          { content: '', styles: variantStyle },
        ]);
      }
    }

    const gValue = g.products.reduce((t, p) => t + (p.onHand ?? 0) * p.retailPrice, 0);
    // The subtotal label lives in the WIDE product column — the narrow NO.
    // column must never receive long text (it wraps character-by-character).
    autoTable(doc, {
      startY: y,
      head: [COLS],
      body: body as never,
      foot: [[
        { content: '', styles: {} },
        { content: `SUBTOTAL — ${g.category}`, styles: { fontStyle: 'bold', textColor: NAVY as unknown as import('jspdf-autotable').Color, fontSize: 6.8 } },
        { content: '', styles: {} },
        { content: `${g.products.length} products`, styles: {} },
        { content: '', styles: {} },
        { content: fmtInt(gUnits), styles: { halign: 'right' } },
        { content: fmtMoney(gValue), styles: { halign: 'right' } },
        { content: '', styles: {} },
      ] as never],
      theme: 'grid',
      styles: {
        font: 'helvetica', fontSize: 7.4, textColor: INK, lineColor: LINE, lineWidth: 0.4,
        // Opaque white base fill on EVERY body cell: the gold page watermark
        // sits behind the page but must never ghost through the data table.
        fillColor: [255, 255, 255],
        cellPadding: { top: 3.2, right: 4, bottom: 3.2, left: 4 }, valign: 'middle', overflow: 'linebreak',
      },
      headStyles: { fillColor: NAVY_HEAD, textColor: 255, fontStyle: 'bold', fontSize: 6.4, halign: 'left' },
      footStyles: { fillColor: FOOT_BG, textColor: NAVY, fontStyle: 'bold', fontSize: 6.8 },
      alternateRowStyles: { fillColor: PANEL },
      columnStyles: colStyles as never,
      margin: { left: M, right: M, top: 56, bottom: 46 },
      didDrawPage: (d) => stampUnderlay(d.pageNumber),
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
  }

  // ------------------------------ grand total -------------------------------
  if (groups.length > 0) {
    ensureSpace(60);
    doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.roundedRect(M, y, CW, 32, 4, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text(
      truncPdf(doc, `TOTAL — ${fmtInt(grand.products)} products · ${fmtInt(grand.units)} units on hand`, CW - 130),
      M + 12,
      y + 20,
    );
    doc.setFontSize(11.5);
    doc.setTextColor(GOLD_L[0], GOLD_L[1], GOLD_L[2]);
    doc.text(fmtMoney(grand.value), W - M - 12, y + 20.5, { align: 'right' });
    y += 32 + 26;
  }

  // ------------------------------ certification ------------------------------
  // When the sign-off lands on a fresh page, start it lower — a lone block
  // at the very top of the page reads like a mistake; a centered official
  // sign-off page reads deliberate.
  const certStartY = y;
  ensureSpace(196);
  if (y !== certStartY) y += 90;
  sectionHead('Certification & sign-off');

  const note =
    `This Products & Inventory Sheet (Ref ${data.reference}) was generated directly from the live point-of-sale inventory of ` +
    `${orgName} on ${stamp} and reflects stock on hand as recorded at the moment of generation — ${data.scope.label}. ` +
    (data.inStockOnly ? 'This issue lists only items with stock on hand at the time of generation. ' : '') +
    `Prices are quoted in Ghana Cedis (GHS); line values are computed at current retail prices. ` +
    `Stock positions change continuously with trading, so quantities are indicative at the time of issue.`;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
  const wrapped = doc.splitTextToSize(note, CW - 8) as string[];
  for (const line of wrapped) {
    ensureSpace(12);
    doc.text(line, M + 2, y);
    y += 10.6;
  }
  y += 18;

  // Signature grid
  const sigW = (CW - 48) / 3;
  const sigs: { label: string; note?: string }[] = [
    { label: 'Prepared by', note: 'Repent Enterprise POS — auto-generated' },
    { label: 'Verified by' },
    { label: 'Approved by — Proprietor' },
  ];
  sigs.forEach((sg, i) => {
    const x = M + i * (sigW + 24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(FAINT[0], FAINT[1], FAINT[2]);
    doc.text(sg.label.toUpperCase(), x, y);
    doc.setDrawColor(INK[0], INK[1], INK[2]);
    doc.setLineWidth(0.7);
    doc.line(x, y + 22, x + sigW, y + 22);
    if (sg.note) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(5.8);
      doc.setTextColor(FAINT[0], FAINT[1], FAINT[2]);
      doc.text(truncPdf(doc, sg.note, sigW), x, y + 31);
    }
  });
  y += 58;

  // Full logo lockup (emblem + wordmark + tagline) as the issuing mark.
  if (logos.lockup) {
    try {
      const lh = 58;
      const lw = Math.round(lh * (640 / 432));
      doc.addImage(logos.lockup, 'PNG', (W - lw) / 2, y, lw, lh);
      y += lh + 10;
      const contact2 = [org.address, org.phone, org.email].filter(Boolean).join('   ·   ');
      if (contact2) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
        doc.text(truncPdf(doc, contact2, CW), W / 2, y, { align: 'center' });
      }
    } catch {
      /* a bad logo must never block the sheet */
    }
  }

  // ------------------------------ page chrome --------------------------------
  // Three-part footer with guarded lanes: credit (left, fixed ~137pt), the
  // document line (middle, starts at x=195 and truncates before the page
  // number), and "Page X of Y" (right) — never overlapping even for long
  // organization names.
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    doc.text('Developed and Powered by KINGSTECH PLC', M, H - 22);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 22, { align: 'right' });
    doc.setFontSize(6.5);
    doc.setTextColor(FAINT[0], FAINT[1], FAINT[2]);
    doc.text(truncPdf(doc, `${orgName} · Official Products & Inventory Sheet · ${data.reference}`, W - M - 55 - 195), 195, H - 22);
  }

  return doc;
}

/** Browser convenience: build the sheet and trigger the download. */
export async function downloadInventorySheetPdf(data: InventorySheetData): Promise<void> {
  const [emblem, lockup, watermark] = await Promise.all([
    fetchSheetLogo('/brand/logo-emblem-640.png'),
    fetchSheetLogo('/brand/logo-full-640.png'),
    fetchSheetLogo('/brand/emblem-watermark-gold.png'),
  ]);
  const doc = await buildInventorySheetPdf(data, { emblem, lockup, watermark });
  doc.save(sheetFilename(data.org.legalName || data.org.name, data.generatedAt));
}
