// Repent Enterprise — Reports PDF attribution specimen (this task).
// Renders a minimal Sales Summary report through the REAL export path
// (exportBrandedPdf) with a preparedBy attribution, then the checker reads
// the text back out. jsPDF's doc.save() writes to disk under Node.
// Run: bun scripts/gen-report-pdf-specimen.ts
// Developed and Powered by KINGSTECH PLC.
import * as fs from 'fs';
import * as path from 'path';
import { exportBrandedPdf } from '../src/components/modules/reports-pdf';
import type { ReportData } from '../src/components/modules/reports';

async function main() {
  const data: ReportData = {
    type: 'sales_summary',
    title: 'Sales Summary',
    columns: [
      { key: 'date', label: 'Date', kind: 'date' },
      { key: 'orders', label: 'Orders', kind: 'qty' },
      { key: 'gross', label: 'Gross sales', kind: 'money' },
      { key: 'net', label: 'Net sales', kind: 'money' },
    ],
    rows: [
      { date: '2026-12-28', orders: 41, gross: 580000, net: 580000 },
      { date: '2026-12-29', orders: 37, gross: 512500, net: 510000 },
      { date: '2026-12-30', orders: 52, gross: 726300, net: 726300 },
    ],
    totals: { date: null, orders: 130, gross: 1818800, net: 1816300 },
    meta: {},
  };
  const out = path.resolve(__dirname, '../download/REPENT-ENTERPRISE-Report-Attribution-Specimen.pdf');
  await exportBrandedPdf({
    data,
    orgName: 'Repent Enterprise',
    ccy: 'GHS',
    rangeLabel: 'Last 3 days',
    filename: out.replace(/\.pdf$/, ''),
    chart: null,
    extraChart: null,
    kpis: [
      { title: 'Orders', value: '130' },
      { title: 'Gross sales', value: 'GHS 18,188.00' },
    ],
    insights: ['Sales are trending upward over the period.'],
    logo: null,
    preparedBy: { name: 'Nana Yaa Asantewaa', role: 'INVENTORY_OFFICER', email: 'inventory@repententerprise.com' },
  });
  const bytes = fs.statSync(out).size;
  console.log(`REPORT SPECIMEN generated: ${out} bytes=${bytes}`);
  if (bytes < 5_000) throw new Error('Report PDF suspiciously small');
}

main().catch((e) => { console.error(e); process.exit(1); });
