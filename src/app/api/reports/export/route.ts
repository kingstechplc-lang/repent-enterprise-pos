// Repent Enterprise — report CSV export: streams any report from the reports
// engine as a spreadsheet-safe CSV file (Content-Type text/csv, attachment).
// CSV injection protection: any cell beginning with =, +, - or @ is prefixed
// with a single quote so spreadsheet apps never evaluate it as a formula.
// Developed and Powered by KINGSTECH PLC.
import { NextRequest, NextResponse } from 'next/server';
import { route, resolveBranchScope, ApiError, audit } from '@/lib/api';
import { GET as runReport } from '../route';

/** Formats one cell for CSV; guards against formula injection (=, +, -, @). */
function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replaceAll('"', '""')}"`;
  return s;
}

export const GET = route({ permission: 'reports.view' }, async (ctx) => {
  const sp = ctx.searchParams;
  const report = sp.get('report') ?? '';
  const format = (sp.get('format') ?? 'csv').toLowerCase();
  if (format !== 'csv') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Only CSV export is supported at this time.');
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
  const data = body.data as {
    type: string; title: string;
    columns: { key: string; label: string; kind: string; summarize?: boolean }[];
    rows: Record<string, string | number | null>[];
    totals: Record<string, number | null> | null;
    meta: Record<string, any>;
  };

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

  const from = sp.get('from') ? `_${sp.get('from')}` : '';
  const to = sp.get('to') ? `_${sp.get('to')}` : '';
  const filename = `repent-${data.type}${from}${to}.csv`;

  await audit({
    orgId: ctx.user.orgId,
    branchId: resolveBranchScope(ctx.user, sp.get('branchId')?.trim() || null) ?? undefined,
    userId: ctx.user.id,
    action: 'report.exported',
    entityType: 'Report',
    entityId: data.type,
    meta: { report: data.type, format: 'csv', from: sp.get('from') ?? null, to: sp.get('to') ?? null, rows: data.rows.length },
  });

  return new NextResponse(lines.join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
});
