// Repent Enterprise — generic-attribution variant check (this task).
// An account whose NAME is a role word ("Cashier (Main)") must still print a
// DISAMBIGUATING attribution on the documents: the login handle is appended
// ("Cashier (Main) — cashier@repententerprise.com"), so two such staff stay
// distinguishable in the audit trail. Renders a minimal sheet of each kind
// through the REAL builders and hands the PDFs to check-sheet-meta.py.
// Run: bun scripts/check-generic-attribution.ts && \
//      ATTRIBUTION_NAME=Cashier python3 scripts/check-sheet-meta.py /tmp/generic-filled.pdf /tmp/generic-blank.pdf
// Developed and Powered by KINGSTECH PLC.
import * as fs from 'fs';
import * as path from 'path';
import {
  buildInventorySheetPdf,
  buildBlankInventorySheetPdf,
  sheetReference,
  type InventorySheetData,
} from '../src/components/modules/inventory-sheet-pdf';
import { documentStaffLine } from '../src/lib/staff-display';

async function main() {
  // An account named after its role — the exact case the owner flagged
  // ("documents saying Admin, cashier, sales person instead of who").
  const preparedBy = {
    name: 'Cashier (Main)',
    role: 'CASHIER',
    email: 'cashier@repententerprise.com',
  };
  const line = documentStaffLine(preparedBy);
  console.log('expected attribution line:', line);
  if (!line || !line.includes('cashier@repententerprise.com')) {
    throw new Error(`documentStaffLine did not disambiguate a generic name: ${line}`);
  }

  const base: InventorySheetData = {
    org: {
      name: 'Repent Enterprise', legalName: 'Repent Enterprise',
      address: null, phone: null, email: null,
      currency: 'GHS', currencySymbol: 'GH₵',
    },
    scope: { label: 'All branches & warehouses' },
    reference: sheetReference(new Date()),
    generatedAt: new Date().toISOString(),
    preparedBy,
    inStockOnly: false,
    groups: [
      {
        category: 'Provisions',
        products: [
          {
            id: 'p1', sku: 'PROV-RICE-5', name: 'Perfume Rice 5kg', brand: 'Royal Feast', unit: 'bag',
            retailPrice: 12000, reorderLevel: 10, trackStock: true, subcategory: 'Rice & Grains',
            onHand: 160, variants: [],
          },
        ],
      },
    ],
    summary: { products: 1, units: 160, value: 1920000, categories: 1, inStock: 1, lowStock: 0, outOfStock: 0, variants: 0 },
  };

  const filled = await buildInventorySheetPdf(base, { emblem: null, lockup: null, watermark: null });
  fs.writeFileSync('/tmp/generic-filled.pdf', Buffer.from(filled.output('arraybuffer') as ArrayBuffer));
  const blank = await buildBlankInventorySheetPdf(
    { org: base.org, scope: base.scope, reference: base.reference, generatedAt: base.generatedAt, preparedBy },
    { emblem: null, lockup: null, watermark: null },
  );
  fs.writeFileSync('/tmp/generic-blank.pdf', Buffer.from(blank.output('arraybuffer') as ArrayBuffer));
  console.log('generic variants written: /tmp/generic-filled.pdf /tmp/generic-blank.pdf');
}

main().catch((e) => { console.error(e); process.exit(1); });
