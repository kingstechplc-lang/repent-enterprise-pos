// Repent Enterprise — report exports: streams any report from the reports
// engine as CSV, branded Excel (.xlsx) or JSON (permission reports.export).
// CSV injection protection: any cell beginning with =, +, - or @ is prefixed
// with a single quote so spreadsheet apps never evaluate it as a formula.
// Excel exports are brand-styled (navy header band, gold accents) with money
// written as real numbers so spreadsheets can compute on them.
// Developed and Powered by KINGSTECH PLC.
import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { route, resolveBranchScope, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { GET as runReport } from '../route';

type ExportColumn = { key: string; label: string; kind: string; summarize?: boolean };
type ExportData = {
  type: string; title: string;
  columns: ExportColumn[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number | null> | null;
  meta: Record<string, any>;
};

/** Formats one cell for CSV; guards against formula injection (=, +, -, @). */
function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replaceAll('"', '""')}"`;
  return s;
}

export const GET = route({ permission: 'reports.export' }, async (ctx) => {
  const sp = ctx.searchParams;
  const report = sp.get('report') ?? '';
  const format = (sp.get('format') ?? 'csv').toLowerCase();
  if (!['csv', 'xlsx', 'json'].includes(format)) {
    throw new ApiError(400, 'VALIDATION_ERROR', `Unsupported export format "${format}". Available: csv, xlsx, json.`);
  }

  // Re-run the reports engine in this request context (auth/branch scope shared).
  const url = new URL(ctx.req.url);
  url.searchParams.delete('report');
  url.searchParams.delete('format');
  url.searchParams.set('type', report);
  const engineReq = new NextRequest(url, { headers: ctx.req.headers });
  const engineRes = await runReport(engineReq) as NextResponse;
  const body = await engineRes.json().catch(() => null);
  if (!engineRes.ok || !body?.ok) {
    throw new ApiError(engineRes.status ?? 500, body?.error?.code ?? 'INTERNAL', body?.error?.message ?? 'Report failed.');
  }
  const data = body.data as ExportData;

  const from = sp.get('from');
  const to = sp.get('to');
  const filename = `repent-${data.type}${from ? `_${from}` : ''}${to ? `_${to}` : ''}`;
  const branchName = sp.get('branchName') || null;

  await audit({
    orgId: ctx.user.orgId,
    branchId: resolveBranchScope(ctx.user, sp.get('branchId')?.trim() || null) ?? undefined,
    userId: ctx.user.id,
    action: 'report.exported',
    entityType: 'Report',
    entityId: data.type,
    meta: { report: data.type, format, from: from ?? null, to: to ?? null, rows: data.rows.length },
  });

  // ---------------------------------------------------------------- JSON
  if (format === 'json') {
    return new NextResponse(JSON.stringify({ exportedAt: new Date().toISOString(), format: 'json', ...data }, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  // ---------------------------------------------------------------- CSV
  if (format === 'csv') {
    const lines: string[] = [];
    lines.push(data.columns.map((c) => csvCell(c.label)).join(','));
    for (const row of data.rows) {
      lines.push(data.columns.map((c) => {
        const v = row[c.key];
        if (c.kind === 'money') return csvCell(v === null || v === undefined ? '' : (Number(v) / 100).toFixed(2));
        if (c.kind === 'pct') return csvCell(v === null || v === undefined ? '' : (Number(v) / 100).toFixed(2) + '%');
        if (c.kind === 'date' && v) return csvCell(String(v).slice(0, 10));
        return csvCell(v);
      }).join(','));
    }
    if (data.totals) {
      lines.push([
        csvCell('TOTAL'),
        ...data.columns.slice(1).map((c) => {
          const v = data.totals![c.key];
          if (v === null || v === undefined) return csvCell('');
          return csvCell(c.kind === 'money' ? (v / 100).toFixed(2) : String(v));
        }),
      ].join(','));
    }
    // Inventory valuation: grand total covers every product, not just the top 100.
    if (data.type === 'inventory_valuation' && typeof data.meta?.grandTotalValue === 'number') {
      lines.push([
        csvCell('GRAND TOTAL (all products)'),
        csvCell(''), csvCell(String(data.meta.grandTotalUnits ?? '')),
        csvCell(''), csvCell((data.meta.grandTotalValue / 100).toFixed(2)),
      ].join(','));
    }
    return new NextResponse(lines.join('\r\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  // ---------------------------------------------------------------- XLSX (branded)
  const org = await db.organization.findUnique({ where: { id: ctx.user.orgId! }, select: { name: true, currencySymbol: true } });
  const currency = org?.currencySymbol ?? 'GH₵';
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Repent Enterprise POS';
  wb.created = new Date();
  const ws = wb.addWorksheet(data.title.replace(/[\\/*?:[\]]/g, '').slice(0, 31));

  const rangeLabel = from || to
    ? `Period: ${from ?? '…'} to ${to ?? '…'}${branchName ? ` · Branch: ${branchName}` : ''}`
    : `As at ${new Date().toISOString().slice(0, 10)}${branchName ? ` · Branch: ${branchName}` : ''}`;

  // Brand band: org name on navy, report title on gold.
  ws.mergeCells(1, 1, 1, Math.max(1, data.columns.length));
  const orgCell = ws.getCell(1, 1);
  orgCell.value = org?.name ?? 'Repent Enterprise';
  orgCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  orgCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1D3A' } };
  orgCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 26;

  ws.mergeCells(2, 1, 2, Math.max(1, data.columns.length));
  const titleCell = ws.getCell(2, 1);
  titleCell.value = `${data.title} — ${rangeLabel}`;
  titleCell.font = { bold: true, size: 11, color: { argb: 'FF1F2937' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7EDD3' } };
  ws.getRow(2).height = 18;

  ws.addRow([]);
  const headerRow = ws.addRow(data.columns.map((c) => c.label));
  headerRow.height = 20;
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF152A4C' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle' };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFC9981F' } } };
  });

  const moneyCols = new Set(data.columns.filter((c) => c.kind === 'money').map((c) => c.key));
  for (const row of data.rows) {
    const r = ws.addRow(data.columns.map((c) => {
      const v = row[c.key];
      if (v === null || v === undefined || v === '') return '';
      if (c.kind === 'money') return Number(v) / 100;
      if (c.kind === 'pct') return Number(v) / 100;
      if (c.kind === 'date') return String(v).slice(0, 10);
      if (c.kind === 'qty' || c.kind === 'int') return Number(v);
      return String(v);
    }));
    r.eachCell((cell, colNumber) => {
      const col = data.columns[colNumber - 1];
      if (col?.kind === 'money') cell.numFmt = `#,##0.00 "${currency}"`;
      if (col?.kind === 'pct') cell.numFmt = '0.00"%"';
      if (col?.kind === 'qty' || col?.kind === 'int') cell.numFmt = '#,##0';
      if (col && (col.kind === 'money' || col.kind === 'qty' || col.kind === 'int' || col.kind === 'pct')) {
        cell.alignment = { horizontal: 'right' };
      }
    });
  }

  if (data.totals) {
    const totalsRow = ws.addRow(data.columns.map((c, idx) => {
      if (idx === 0) return 'TOTAL';
      const v = data.totals![c.key];
      if (v === null || v === undefined) return '';
      if (c.kind === 'money') return v / 100;
      if (c.kind === 'pct') return v / 100;
      return v;
    }));
    totalsRow.font = { bold: true };
    totalsRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F5FB' } };
      cell.border = { top: { style: 'double', color: { argb: 'FF152A4C' } } };
    });
  }
  if (data.type === 'inventory_valuation' && typeof data.meta?.grandTotalValue === 'number') {
    const grand = ws.addRow([
      'GRAND TOTAL (all products)', '', Number(data.meta.grandTotalUnits ?? 0), '', Number(data.meta.grandTotalValue) / 100,
    ]);
    grand.font = { bold: true, color: { argb: 'FF7A5A0E' } };
    grand.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7EDD3' } };
    });
  }

  const footer = ws.addRow([]);
  ws.mergeCells(footer.number + 1, 1, footer.number + 1, Math.max(1, data.columns.length));
  const footerCell = ws.getCell(footer.number + 1, 1);
  footerCell.value = `Generated ${new Date().toLocaleString('en-GB', { timeZone: 'Africa/Accra' })} · Amounts in ${currency} · Developed and Powered by KINGSTECH PLC`;
  footerCell.font = { italic: true, size: 9, color: { argb: 'FF6B7280' } };

  // Sensible column widths (cap so labels stay readable).
  ws.columns.forEach((column, idx) => {
    const header = data.columns[idx]?.label ?? '';
    let max = header.length + 4;
    for (const row of data.rows.slice(0, 200)) {
      const v = row[data.columns[idx]?.key ?? ''];
      const len = v === null || v === undefined ? 0 : String(
        data.columns[idx]?.kind === 'money' ? (Number(v) / 100).toFixed(2) : v,
      ).length;
      if (len > max) max = len;
    }
    column.width = Math.min(42, Math.max(10, max + 2));
  });
  ws.views = [{ state: 'frozen', ySplit: 4 }];

  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
});
