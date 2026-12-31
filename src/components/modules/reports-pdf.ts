// Repent Enterprise — branded PDF export for the reports module (Task 59).
// Developed and Powered by KINGSTECH PLC.
//
// The export used to print only the results table. It now CAPTURES the full
// analysis the owner sees on screen, for the selected report + channel +
// chart format: the org logo in the brand band, the KPI "key figures"
// cards, the available charts (trend / bars / histogram / donut — the exact
// format the user selected) drawn as NATIVE VECTOR charts with jsPDF
// primitives, the auto-computed insights, and then the table.
//
// Vector charts (not screenshots) on purpose: they stay crisp at any zoom,
// never depend on the viewer's dark/light theme, and always remain legible
// on the white PDF page. Every number comes from the server-computed
// report — nothing is fabricated client-side.
import type { ReportData } from './reports';
import { documentStaffLine, type StaffAttribution } from '@/lib/staff-display';

export type PdfColor = [number, number, number];

export type PdfChart =
  | {
      kind: 'series'; title: string; ccy: string;
      series: { name: string; color: PdfColor; axis: 'money' | 'count' }[];
      points: { label: string; values: number[] }[];
    }
  | { kind: 'vbars'; title: string; unit: 'money' | 'qty'; ccy: string; bars: { name: string; value: number; color: PdfColor }[] }
  | { kind: 'hbars'; title: string; unit: 'money' | 'qty'; ccy: string; bars: { name: string; value: number; color: PdfColor }[] }
  | { kind: 'histogram'; title: string; ccy: string; bucketLabel: string; buckets: { label: string; count: number }[] }
  | { kind: 'donut'; title: string; ccy: string; valueLabel: string; slices: { name: string; value: number; color: PdfColor }[] };

export type PdfKpi = { title: string; value: string; sub?: string };

// Light-theme chart palette (the export page is always white).
export const PDF_PALETTE: PdfColor[] = [
  [31, 58, 106],    // chart-1 navy
  [201, 152, 31],   // chart-2 gold
  [5, 150, 105],    // chart-3 emerald
  [225, 29, 72],    // chart-4 rose
  [2, 132, 199],    // chart-5 sky
  [93, 133, 194],   // navy-400
  [227, 195, 92],   // gold-300
];

/** jsPDF's built-in fonts are WinAnsi-only: the cedi sign (\u20B5) falls back
 *  to a wrong glyph ("\u00b5") and a few math symbols are missing. Everything
 *  drawn through doc.text (incl. autoTable cells) goes through this map, so
 *  money reads "GHS 1,467.30" — the ISO code — instead of a garbled symbol. */
const PDF_TEXT_MAP: Record<string, string> = { '\u20B5': 'S', '\u2264': '<=', '\u2265': '>=' };
function safePdfText(s: string): string {
  return s.replace(/[\u20B5\u2264\u2265]/g, (ch) => PDF_TEXT_MAP[ch] ?? ch);
}

const fmtMaj = (n: number) => n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtInt = (n: number) => n.toLocaleString('en-GH');
const axisMoney = (ccy: string, v: number) => (Math.abs(v) >= 1000 ? `${ccy}${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${ccy}${Math.round(v)}`);
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—');

function cellText(col: { kind: string }, v: string | number | null): string {
  if (v === null || v === undefined || v === '') return '';
  if (col.kind === 'money') return fmtMaj(Number(v) / 100);
  if (col.kind === 'pct') return `${(Number(v) / 100).toFixed(2)}%`;
  if (col.kind === 'date') return String(v).slice(0, 10);
  return String(v);
}

/** Fetches the deployed organization emblem as a data URL (never throws —
 *  a missing logo must never block an export). */
export async function fetchOrgLogo(): Promise<string | null> {
  try {
    const res = await fetch('/brand/logo-emblem-192.png');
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

// ------------------------------ drawing helpers ------------------------------

type Doc = import('jspdf').jsPDF;

/** A "nice" axis maximum (1 / 2 / 2.5 / 5 × 10^k ≥ max). */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(max)));
  for (const m of [1, 2, 2.5, 5, 10]) if (max <= m * exp) return m * exp;
  return 10 * exp;
}

/** Truncates a string so it never exceeds maxW at the CURRENT font settings. */
function truncPdf(doc: Doc, s: string, maxW: number): string {
  let t = s;
  while (t.length > 1 && doc.getTextWidth(t) > maxW) t = t.slice(0, t.length - 2);
  return t === s ? t : `${t}…`;
}

/** Shrink-to-fit text (down to minSize) then truncate — for KPI values. */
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

/** A filled donut sector approximated as a closed polygon fan (6° arcs). */
function donutSector(doc: Doc, cx: number, cy: number, rOut: number, rIn: number, a0: number, a1: number, color: PdfColor) {
  const steps = Math.max(2, Math.ceil(((a1 - a0) * 180) / Math.PI / 6));
  const at = (r: number, a: number): [number, number] => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const pts: [number, number][] = [at(rIn, a0), at(rOut, a0)];
  for (let i = 1; i <= steps; i++) pts.push(at(rOut, a0 + ((a1 - a0) * i) / steps));
  pts.push(at(rIn, a1));
  for (let i = steps - 1; i >= 0; i--) pts.push(at(rIn, a0 + ((a1 - a0) * i) / steps));
  doc.setFillColor(color[0], color[1], color[2]);
  const rel: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) rel.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  doc.lines(rel, pts[0][0], pts[0][1], [1, 1], 'F', true);
}

/** Light tint of a color (mixed with white) — used for background count bars. */
function tint(color: PdfColor, amount: number): PdfColor {
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return [mix(color[0]), mix(color[1]), mix(color[2])];
}

// ------------------------------ chart renderers ------------------------------

function drawSeriesChart(doc: Doc, c: Extract<PdfChart, { kind: 'series' }>, x0: number, y0: number, w: number): number {
  const H = 166;
  const padL = 48, padR = 10, padT = 8, padB = 26;
  const plotW = w - padL - padR;
  const plotH = H - padT - padB;
  const moneyIdx = c.series.map((s, i) => ({ i, axis: s.axis })).filter((s) => s.axis === 'money').map((s) => s.i);
  const countIdx = c.series.map((s, i) => ({ i, axis: s.axis })).filter((s) => s.axis === 'count').map((s) => s.i);
  const moneyMax = niceMax(Math.max(0.01, ...c.points.flatMap((p) => moneyIdx.map((i) => Math.abs(p.values[i] ?? 0)))));
  const countMax = Math.max(1, ...c.points.flatMap((p) => countIdx.map((i) => Math.abs(p.values[i] ?? 0))));

  // gridlines + money axis labels (4 divisions)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(120, 128, 144);
  for (let g = 0; g <= 4; g++) {
    const gy = y0 + padT + (plotH * g) / 4;
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.4);
    doc.line(x0 + padL, gy, x0 + padL + plotW, gy);
    doc.text(axisMoney(c.ccy, (moneyMax * (4 - g)) / 4), x0 + padL - 4, gy + 2.5, { align: 'right' });
  }
  // count bars behind everything (scaled to 45% of the plot)
  for (const i of countIdx) {
    const color = c.series[i].color;
    const n = c.points.length;
    const step = plotW / Math.max(1, n - 1);
    const bw = Math.min(10, step * 0.55);
    doc.setFillColor(...tint(color, 0.72));
    c.points.forEach((p, k) => {
      const v = Number(p.values[i] ?? 0);
      if (v <= 0) return;
      const bh = (v / countMax) * plotH * 0.45;
      const bx = Math.max(x0 + padL, x0 + padL + k * step - bw / 2);
      doc.rect(bx, y0 + padT + plotH - bh, Math.min(bw, x0 + padL + plotW - bx), bh, 'F');
    });
    // one honest scale marker for the count axis
    doc.setFontSize(6); doc.setTextColor(150, 156, 170);
    doc.text(fmtInt(countMax), x0 + padL + plotW + 4, y0 + padT + 2.5);
    doc.text('0', x0 + padL + plotW + 4, y0 + padT + plotH);
  }
  // money lines on top — continuous: each segment joins point k-1's value to
  // point k's value (a chain, never detached steps).
  const px = (k: number) => x0 + padL + (plotW * k) / Math.max(1, c.points.length - 1);
  const py = (v: number) => y0 + padT + plotH - (v / moneyMax) * plotH;
  for (const i of moneyIdx) {
    const color = c.series[i].color;
    doc.setDrawColor(color[0], color[1], color[2]); doc.setLineWidth(1.6);
    for (let k = 1; k < c.points.length; k++) {
      doc.line(px(k - 1), py(Number(c.points[k - 1].values[i] ?? 0)), px(k), py(Number(c.points[k].values[i] ?? 0)));
    }
  }
  // x labels — subsampled to ≤ 10
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(107, 114, 128);
  const every = Math.max(1, Math.ceil(c.points.length / 10));
  c.points.forEach((p, k) => {
    if (k % every !== 0 && k !== c.points.length - 1) return;
    const px = x0 + padL + (plotW * k) / Math.max(1, c.points.length - 1);
    doc.text(p.label, px, y0 + padT + plotH + 11, { align: k === 0 ? 'left' : k === c.points.length - 1 ? 'right' : 'center' });
  });
  // legend under the plot — clear of the date labels row
  let lx = x0 + padL;
  const ly = y0 + H - 3;
  doc.setFontSize(7);
  for (const s of c.series) {
    doc.setFillColor(s.color[0], s.color[1], s.color[2]);
    doc.rect(lx, ly - 5, 7, 7, 'F');
    lx += 10;
    const name = truncPdf(doc, s.name, 110);
    doc.setTextColor(60, 66, 80);
    doc.text(name, lx, ly);
    lx += doc.getTextWidth(name) + 14;
    if (lx > x0 + padL + plotW - 90) break;
  }
  return H;
}

function drawVBarsChart(doc: Doc, c: Extract<PdfChart, { kind: 'vbars' }>, x0: number, y0: number, w: number): number {
  const n = c.bars.length;
  if (n === 0) return 0;
  const H = 130;
  const padL = 48, padR = 8, padT = 10, padB = 18;
  const plotW = w - padL - padR;
  const plotH = H - padT - padB;
  const maxV = niceMax(Math.max(0.01, ...c.bars.map((b) => Math.abs(b.value))));
  const step = plotW / n;
  const bw = Math.min(46, step * 0.62);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(120, 128, 144);
  for (let g = 0; g <= 4; g++) {
    const gy = y0 + padT + (plotH * g) / 4;
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.4);
    doc.line(x0 + padL, gy, x0 + padL + plotW, gy);
    const v = (maxV * (4 - g)) / 4;
    doc.text(c.unit === 'money' ? axisMoney(c.ccy, v) : fmtInt(v), x0 + padL - 4, gy + 2.5, { align: 'right' });
  }
  c.bars.forEach((b, k) => {
    const bx = x0 + padL + k * step + (step - bw) / 2;
    const bh = (Math.abs(b.value) / maxV) * plotH;
    doc.setFillColor(b.color[0], b.color[1], b.color[2]);
    doc.rect(bx, y0 + padT + plotH - bh, bw, bh, 'F');
    if (n <= 14) {
      doc.setFontSize(6); doc.setTextColor(107, 114, 128);
      const label = c.unit === 'money' ? `${c.ccy}${Math.abs(b.value) >= 1000 ? `${(b.value / 1000).toFixed(1)}k` : fmtMaj(b.value)}` : fmtInt(b.value);
      doc.text(label, bx + bw / 2, y0 + padT + plotH - bh - 3, { align: 'center' });
    }
    const every = Math.max(1, Math.ceil(n / 12));
    if (k % every === 0 || k === n - 1) {
      doc.setFontSize(6.5);
      doc.text(truncPdf(doc, b.name, step * 1.15), x0 + padL + k * step + step / 2, y0 + padT + plotH + 11, { align: 'center' });
    }
  });
  return H;
}

function drawHBarsChart(doc: Doc, c: Extract<PdfChart, { kind: 'hbars' }>, x0: number, y0: number, w: number): number {
  const n = c.bars.length;
  if (n === 0) return 0;
  const rowH = 17;
  const H = 10 + n * rowH + 6;
  const nameW = Math.min(170, w * 0.34);
  const barX = x0 + nameW + 6;
  const barW = w - nameW - 12;
  const maxV = Math.max(0.01, ...c.bars.map((b) => Math.abs(b.value)));
  c.bars.forEach((b, k) => {
    const by = y0 + 8 + k * rowH;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(55, 62, 76);
    doc.text(truncPdf(doc, b.name, nameW - 8), x0 + nameW, by, { align: 'right' });
    const fill = (Math.abs(b.value) / maxV) * barW;
    doc.setFillColor(b.color[0], b.color[1], b.color[2]);
    doc.roundedRect(barX, by - 7, Math.max(1, fill), 10, 2, 2, 'F');
    const label = c.unit === 'money' ? `${c.ccy} ${fmtMaj(b.value)}` : fmtInt(b.value);
    doc.setFontSize(6.5); doc.setTextColor(60, 66, 80);
    if (fill + 6 + doc.getTextWidth(label) > barW) {
      doc.setTextColor(255, 255, 255);
      doc.text(label, barX + Math.max(1, fill) - 3, by, { align: 'right' });
    } else {
      doc.text(label, barX + fill + 5, by);
    }
  });
  return H;
}

function drawHistogramChart(doc: Doc, c: Extract<PdfChart, { kind: 'histogram' }>, x0: number, y0: number, w: number): number {
  const n = c.buckets.length;
  if (n === 0) return 0;
  const H = 120;
  const padL = 30, padR = 8, padT = 10, padB = 16;
  const plotW = w - padL - padR;
  const plotH = H - padT - padB;
  const maxC = niceMax(Math.max(1, ...c.buckets.map((b) => b.count)));
  const step = plotW / n;
  const bw = Math.min(52, step * 0.62);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(120, 128, 144);
  for (let g = 0; g <= 4; g++) {
    const gy = y0 + padT + (plotH * g) / 4;
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.4);
    doc.line(x0 + padL, gy, x0 + padL + plotW, gy);
    doc.text(fmtInt((maxC * (4 - g)) / 4), x0 + padL - 4, gy + 2.5, { align: 'right' });
  }
  doc.setFillColor(...PDF_PALETTE[4]);
  c.buckets.forEach((b, k) => {
    const bx = x0 + padL + k * step + (step - bw) / 2;
    const bh = (b.count / maxC) * plotH;
    doc.rect(bx, y0 + padT + plotH - bh, bw, bh, 'F');
    doc.setFontSize(6.5); doc.setTextColor(107, 114, 128);
    doc.text(b.count ? String(b.count) : '', bx + bw / 2, y0 + padT + plotH - bh - 3, { align: 'center' });
    doc.text(truncPdf(doc, b.label, step * 1.1), x0 + padL + k * step + step / 2, y0 + padT + plotH + 10, { align: 'center' });
  });
  doc.setFontSize(6.5); doc.setTextColor(120, 128, 144);
  doc.text(`Rows in each ${c.bucketLabel} bucket — distribution`, x0 + padL, y0 + H + 2);
  return H + 8;
}

function drawDonutChart(doc: Doc, c: Extract<PdfChart, { kind: 'donut' }>, x0: number, y0: number, w: number): number {
  const total = c.slices.reduce((s, d) => s + d.value, 0);
  if (total <= 0) return 0;
  const rOut = 52, rIn = 31;
  const cx = x0 + rOut + 6;
  const cy = y0 + rOut + 6;
  let angle = -Math.PI / 2;
  for (const s of c.slices) {
    const share = s.value / total;
    if (share <= 0) continue;
    const a1 = angle + share * Math.PI * 2;
    donutSector(doc, cx, cy, rOut, rIn, angle, a1, s.color);
    angle = a1;
  }
  // center caption
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(15, 29, 58);
  doc.text(`${c.ccy} ${fmtMaj(total)}`, cx, cy + 2, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(120, 128, 144);
  doc.text('TOTAL', cx, cy + 11, { align: 'center' });
  // legend
  const legendX = cx + rOut + 22;
  const legendW = x0 + w - legendX;
  const rowH = Math.min(20, Math.max(13, (rOut * 2) / Math.max(1, c.slices.length)));
  c.slices.forEach((s, i) => {
    const ly = y0 + 10 + i * rowH;
    doc.setFillColor(s.color[0], s.color[1], s.color[2]);
    doc.rect(legendX, ly - 6, 8, 8, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(45, 52, 66);
    doc.text(truncPdf(doc, s.name, legendW - 92), legendX + 12, ly);
    doc.setFont('helvetica', 'bold');
    doc.text(`${c.ccy} ${fmtMaj(s.value)}`, x0 + w, ly, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(120, 128, 144);
    doc.text(pct(s.value, total), x0 + w, ly + 8, { align: 'right' });
  });
  return rOut * 2 + 12;
}

function drawChart(doc: Doc, c: PdfChart, x0: number, y0: number, w: number): number {
  switch (c.kind) {
    case 'series': return drawSeriesChart(doc, c, x0, y0, w);
    case 'vbars': return drawVBarsChart(doc, c, x0, y0, w);
    case 'hbars': return drawHBarsChart(doc, c, x0, y0, w);
    case 'histogram': return drawHistogramChart(doc, c, x0, y0, w);
    case 'donut': return drawDonutChart(doc, c, x0, y0, w);
  }
}

// ------------------------------ the export ------------------------------

export async function exportBrandedPdf(opts: {
  data: ReportData;
  orgName: string;
  ccy: string;
  rangeLabel: string;
  filename: string;
  chart: PdfChart | null;
  extraChart: PdfChart | null;
  kpis: PdfKpi[];
  insights: string[];
  logo: string | null;
  /** The signed-in staff member who ran the export — printed on the report
   *  header (audit attribution: a person, never just a role). */
  preparedBy?: StaffAttribution | null;
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const { data } = opts;
  const landscape = data.columns.length > 6;
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  // WinAnsi-safe text for EVERY draw call (this doc instance only): strings
  // and string arrays both pass through safePdfText — autoTable draws its
  // cells through doc.text too, so table content is covered as well.
  const rawText = doc.text.bind(doc);
  (doc as unknown as { text: typeof rawText }).text = ((s: string | string[], x: number, y: number, options?: unknown) =>
    rawText(typeof s === 'string' ? safePdfText(s) : s.map(safePdfText), x, y, options as never)) as typeof rawText;
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;

  // ---- Brand band with the organization logo (Task 59). ----
  doc.setFillColor(15, 29, 58);
  doc.rect(0, 0, W, 72, 'F');
  doc.setFillColor(201, 152, 31);
  doc.rect(0, 70, W, 2.5, 'F');

  let textX = M;
  if (opts.logo) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(M, 13, 46, 46, 6, 6, 'F');
      const lw = 36;
      const lh = Math.round((lw * 110) / 192); // emblem is 192×110
      doc.addImage(opts.logo, 'PNG', M + 5, 13 + (46 - lh) / 2, lw, lh);
      textX = M + 56;
    } catch {
      textX = M; // a bad logo must never block the export
    }
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(opts.orgName, textX, 30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(227, 195, 92);
  doc.text('Reports & Analytics', textX, 46);
  doc.setTextColor(255, 255, 255);
  doc.text(`Generated ${new Date().toLocaleString('en-GB', { timeZone: 'Africa/Accra' })}`, W - M, 30, { align: 'right' });
  // Audit attribution — WHO prepared the report (name · role), never just a
  // role word. Sits between the timestamp and the system credit.
  const staffLine = documentStaffLine(opts.preparedBy);
  doc.setFontSize(8.5);
  if (staffLine) {
    doc.text(truncPdf(doc, `Prepared by ${staffLine}`, Math.min(250, W - M - textX - 60)), W - M, 46, { align: 'right' });
  } else {
    doc.text('Repent Enterprise POS', W - M, 46, { align: 'right' });
  }
  doc.setFontSize(8.5);
  if (staffLine) doc.text('Repent Enterprise POS', W - M, 62, { align: 'right' });

  // ---- Title + range ----
  let y = 96;
  doc.setTextColor(15, 29, 58);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(data.title, M, y);
  y += 15;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 98, 116);
  doc.text(`${opts.rangeLabel} · All amounts in ${opts.ccy}`, M, y);
  y += 18;

  const sectionHead = (label: string) => {
    y += 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(21, 42, 76);
    doc.text(label.toUpperCase(), M, y);
    y += 10;
  };
  const ensureSpace = (needed: number) => {
    if (y + needed > H - 58) {
      doc.addPage();
      y = 56;
    }
  };

  // ---- Key figures (the KPI cards the user sees on screen) ----
  if (opts.kpis.length > 0) {
    const cols = Math.min(opts.kpis.length, landscape ? 5 : 3);
    const gap = 6;
    const bw = (W - M * 2 - gap * (cols - 1)) / cols;
    const bh = 46;
    ensureSpace(bh + gap + 30);
    sectionHead('Key figures');
    for (let i = 0; i < opts.kpis.length; i += cols) {
      const row = opts.kpis.slice(i, i + cols);
      ensureSpace(bh + gap);
      row.forEach((k, j) => {
        const x = M + j * (bw + gap);
        doc.setFillColor(247, 250, 253);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.5);
        doc.roundedRect(x, y, bw, bh, 4, 4, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(107, 114, 128);
        doc.text(truncPdf(doc, k.title.toUpperCase(), bw - 14), x + 7, y + 12);
        const fitted = fitText(doc, k.value, bw - 14, 11, 8);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(fitted.size);
        doc.setTextColor(15, 29, 58);
        doc.text(fitted.text, x + 7, y + 28);
        if (k.sub) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.5);
          doc.setTextColor(120, 128, 144);
          doc.text(truncPdf(doc, k.sub, bw - 14), x + 7, y + 39);
        }
      });
      y += bh + gap;
    }
  }

  // ---- The available charts, in the format the user selected ----
  for (const c of [opts.extraChart, opts.chart]) {
    if (!c) continue;
    ensureSpace(150);
    sectionHead(c.title);
    const drawn = drawChart(doc, c, M, y, W - M * 2);
    if (drawn > 0) y += drawn + 12;
  }

  // ---- Auto-computed insights ----
  if (opts.insights.length > 0) {
    ensureSpace(40 + opts.insights.length * 12);
    sectionHead('Key insights');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const line of opts.insights) {
      const wrapped = doc.splitTextToSize(`•  ${line}`, W - M * 2 - 10);
      ensureSpace(wrapped.length * 11 + 3);
      doc.setTextColor(55, 62, 76);
      doc.text(wrapped, M + 2, y);
      y += wrapped.length * 11 + 3;
    }
  }

  // ---- The results table ----
  const body = data.rows.map((row) => data.columns.map((c) => cellText(c, row[c.key])));
  const foot: string[][] = [];
  if (data.totals) {
    foot.push(data.columns.map((c, idx) => (idx === 0 ? 'TOTAL' : cellText(c, data.totals![c.key] ?? null))));
  }
  if (data.type === 'inventory_valuation' && typeof data.meta?.grandTotalValue === 'number') {
    foot.push(['GRAND TOTAL (all products)', '', fmtInt(Number(data.meta.grandTotalUnits ?? 0)), '', fmtMaj(Number(data.meta.grandTotalValue) / 100)]);
  }
  sectionHead('Results');
  autoTable(doc, {
    startY: y + 2,
    head: [data.columns.map((c) => c.label)],
    body,
    foot: foot.length ? foot : undefined,
    styles: { fontSize: 8, cellPadding: 4, textColor: [31, 41, 55], lineColor: [226, 232, 240], lineWidth: 0.5 },
    headStyles: { fillColor: [21, 42, 76], textColor: 255, fontStyle: 'bold', fontSize: 8 },
    footStyles: { fillColor: [242, 245, 251], textColor: [15, 29, 58], fontStyle: 'bold', fontSize: 8 },
    alternateRowStyles: { fillColor: [247, 250, 253] },
    margin: { left: M, right: M, top: 56, bottom: 44 },
  });

  // ---- Credit + page numbers on every page ----
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 128, 144);
    doc.text('Developed and Powered by KINGSTECH PLC', M, H - 22);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 22, { align: 'right' });
  }
  doc.save(`${opts.filename}.pdf`);
}
