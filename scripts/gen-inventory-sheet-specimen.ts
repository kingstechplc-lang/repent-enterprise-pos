// Repent Enterprise — Official Sheets SPECIMENS (Task 80 + follow-ups).
// Generates print-ready samples of the branded A4 PDFs using the EXACT code
// path production uses (src/components/modules/inventory-sheet-pdf.ts):
//   1. the filled Products & Inventory Sheet — development-seed catalogue
//      (24 products, real prices & stock levels);
//   2. the Blank Stock-Take Sheet — 72 numbered write-in lines.
// Both carry a PREPARED BY / ISSUED BY attribution — the staff member who
// generates the document (the owner's audit rule: a person, never a role
// word). On production the owner generates the same documents from her LIVE
// data via Products → Official sheets (PDF), previewed in the dialog first.
// Run: bun scripts/gen-inventory-sheet-specimen.ts
// Developed and Powered by KINGSTECH PLC.
import * as fs from 'fs';
import * as path from 'path';
import {
  buildInventorySheetPdf,
  buildBlankInventorySheetPdf,
  sheetReference,
  type InventorySheetData,
  type SheetGroup,
  type SheetProductRow,
} from '../src/components/modules/inventory-sheet-pdf';

// ---- the development-seed catalogue (prisma/seed.ts, verbatim figures) ----
type SeedP = {
  sku: string; name: string; cat: string; retail: number;
  brand?: string; unit?: string; stock: [number, number]; reorder?: number;
};
const SEED_PRODUCTS: SeedP[] = [
  { sku: 'PROV-RICE-5', name: 'Perfume Rice 5kg', cat: 'Rice & Grains', retail: 12000, brand: 'Royal Feast', unit: 'bag', stock: [30, 120], reorder: 10 },
  { sku: 'PROV-RICE-25', name: 'Perfume Rice 25kg', cat: 'Rice & Grains', retail: 52000, brand: 'Royal Feast', unit: 'bag', stock: [8, 60], reorder: 5 },
  { sku: 'PROV-OIL-5L', name: 'Frytol Cooking Oil 5L', cat: 'Cooking Oil', retail: 14500, brand: 'Frytol', unit: 'bottle', stock: [15, 70], reorder: 6 },
  { sku: 'PROV-MILO-400', name: 'Milo Tin 400g', cat: 'Beverages', retail: 5500, brand: 'Milo', unit: 'tin', stock: [24, 90], reorder: 10 },
  { sku: 'PROV-MILK-160', name: 'Ideal Evaporated Milk 160g', cat: 'Canned & Packaged Foods', retail: 800, brand: 'Ideal', unit: 'tin', stock: [48, 200], reorder: 20 },
  { sku: 'PROV-TOM-210', name: 'Gino Tomato Paste 210g', cat: 'Canned & Packaged Foods', retail: 1000, brand: 'Gino', unit: 'tin', stock: [60, 240], reorder: 24 },
  { sku: 'PROV-SUGAR-1', name: 'Sugar 1kg', cat: 'Household Essentials', retail: 1800, unit: 'pack', stock: [40, 150], reorder: 15 },
  { sku: 'PROV-SOAP', name: 'Key Soap Multipurpose Bar', cat: 'Household Essentials', retail: 500, brand: 'Key Soap', unit: 'bar', stock: [100, 400], reorder: 40 },
  { sku: 'PROV-LIPTON', name: 'Lipton Yellow Label 50s', cat: 'Beverages', retail: 3200, brand: 'Lipton', unit: 'box', stock: [20, 80], reorder: 8 },
  { sku: 'BK-EB40', name: 'Exercise Book 40 Leaves', cat: 'Exercise Books', retail: 300, unit: 'book', stock: [200, 1000], reorder: 100 },
  { sku: 'BK-PEN-BLUE', name: 'BIC Pen Blue', cat: 'Pens & Pencils', retail: 150, brand: 'BIC', unit: 'pen', stock: [300, 1500], reorder: 100 },
  { sku: 'BK-RULER-30', name: 'Ruler 30cm', cat: 'Office Supplies', retail: 200, unit: 'pcs', stock: [80, 300], reorder: 30 },
  { sku: 'BK-MATH-SHS', name: 'Core Mathematics for SHS', cat: 'Textbooks', retail: 8500, unit: 'book', stock: [12, 40], reorder: 6 },
  { sku: 'BK-DICT', name: 'Oxford Advanced Learner Dictionary', cat: 'Textbooks', retail: 12000, brand: 'Oxford', unit: 'book', stock: [6, 20], reorder: 4 },
  { sku: 'BABY-DIAPER-S3', name: 'Baby Diapers Size 3 (42 pcs)', cat: 'Diapers', retail: 13500, unit: 'pack', stock: [18, 80], reorder: 8 },
  { sku: 'BABY-WIPES-80', name: 'Baby Wipes 80s', cat: 'Bathing & Hygiene', retail: 2200, unit: 'pack', stock: [30, 120], reorder: 12 },
  { sku: 'BABY-BOTTLE-250', name: 'Feeding Bottle 250ml', cat: 'Feeding Products', retail: 3500, unit: 'pcs', stock: [15, 60], reorder: 6 },
  { sku: 'BABY-LOTION-200', name: 'Baby Lotion 200ml', cat: 'Bathing & Hygiene', retail: 2800, unit: 'bottle', stock: [20, 80], reorder: 8 },
  { sku: 'BABY-BATHTUB', name: 'Baby Bathtub', cat: 'Baby Equipment', retail: 9500, unit: 'pcs', stock: [5, 20], reorder: 3 },
  { sku: 'BABY-SOCKS', name: 'Baby Socks (3-Pack)', cat: 'Baby Clothing', retail: 1200, unit: 'pack', stock: [25, 100], reorder: 10 },
  { sku: 'MAT-PADS-10', name: 'Maternity Pads 10s', cat: 'Maternity Essentials', retail: 2800, unit: 'pack', stock: [20, 90], reorder: 8 },
  { sku: 'MAT-BRA', name: 'Nursing Bra', cat: 'Maternity Essentials', retail: 8500, unit: 'pcs', stock: [10, 40], reorder: 4 },
  { sku: 'MAT-PUMP', name: 'Manual Breast Pump', cat: 'Breastfeeding Accessories', retail: 15000, unit: 'pcs', stock: [6, 24], reorder: 3 },
  { sku: 'MAT-CEREAL-400', name: 'Baby Cereal 400g', cat: 'Newborn Essentials', retail: 4200, unit: 'tin', stock: [16, 70], reorder: 8 },
];

const TOP_OF: Record<string, string> = {
  'Rice & Grains': 'Provisions', 'Cooking Oil': 'Provisions', 'Beverages': 'Provisions',
  'Canned & Packaged Foods': 'Provisions', 'Household Essentials': 'Provisions',
  'Textbooks': 'Books & Stationery', 'Exercise Books': 'Books & Stationery',
  'Pens & Pencils': 'Books & Stationery', 'Office Supplies': 'Books & Stationery',
  'Diapers': 'Mother & Babycare', 'Baby Clothing': 'Mother & Babycare', 'Feeding Products': 'Mother & Babycare',
  'Bathing & Hygiene': 'Mother & Babycare', 'Baby Equipment': 'Mother & Babycare',
  'Maternity Essentials': 'Antenatal & Postnatal', 'Postnatal Care': 'Antenatal & Postnatal',
  'Breastfeeding Accessories': 'Antenatal & Postnatal', 'Newborn Essentials': 'Antenatal & Postnatal',
};

/** The seed's stock formula: shop floor + branch share + central warehouse. */
const seedOnHand = (p: SeedP) => p.stock[0] + Math.max(2, Math.floor(p.stock[0] / 3)) + p.stock[1];

function buildData(): InventorySheetData {
  const groupMap = new Map<string, SheetGroup>();
  let units = 0, value = 0, inStock = 0, lowStock = 0, outOfStock = 0;
  for (const p of SEED_PRODUCTS) {
    const onHand = seedOnHand(p);
    units += onHand;
    value += onHand * p.retail;
    if (onHand > 0) {
      inStock += 1;
      if ((p.reorder ?? 0) > 0 && onHand <= (p.reorder ?? 0)) lowStock += 1;
    } else {
      outOfStock += 1;
    }
    const row: SheetProductRow = {
      id: `seed-${p.sku}`, sku: p.sku, name: p.name, brand: p.brand ?? null, unit: p.unit ?? 'pcs',
      retailPrice: p.retail, reorderLevel: p.reorder ?? 0, trackStock: true,
      subcategory: p.cat, onHand, variants: [],
    };
    const top = TOP_OF[p.cat] ?? 'Uncategorised';
    const g = groupMap.get(top) ?? { category: top, products: [] };
    g.products.push(row);
    groupMap.set(top, g);
  }
  const groups = [...groupMap.values()]
    .map((g) => ({ ...g, products: g.products.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.category.localeCompare(b.category));
  const now = new Date();
  return {
    org: {
      name: 'Repent Enterprise', legalName: 'Repent Enterprise',
      address: null, phone: null, email: null,
      currency: 'GHS', currencySymbol: 'GH₵',
    },
    scope: { label: 'All branches & warehouses' },
    reference: sheetReference(now),
    generatedAt: now.toISOString(),
    // The development-seed Inventory Officer — her real name (never the role
    // word) prints as the document's PREPARED BY / ISSUED BY attribution.
    preparedBy: {
      name: 'Nana Yaa Asantewaa',
      role: 'INVENTORY_OFFICER',
      email: 'inventory@repententerprise.com',
    },
    inStockOnly: false,
    groups,
    summary: {
      products: SEED_PRODUCTS.length, units, value, categories: groups.length,
      inStock, lowStock, outOfStock, variants: 0,
    },
  };
}

function dataUrl(file: string): string {
  const buf = fs.readFileSync(path.resolve(__dirname, '../public/brand', file));
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function main() {
  const data = buildData();
  const logos = {
    emblem: dataUrl('logo-emblem-640.png'),
    lockup: dataUrl('logo-full-640.png'),
    watermark: dataUrl('emblem-watermark-gold.png'),
  };
  const doc = await buildInventorySheetPdf(data, logos);
  const out = path.resolve(__dirname, '../download/REPENT-ENTERPRISE-Products-Inventory-Sheet.pdf');
  const bytes = doc.output('arraybuffer') as ArrayBuffer;
  fs.writeFileSync(out, Buffer.from(bytes));
  const pages = doc.getNumberOfPages();
  console.log('SPECIMEN generated:', out);
  console.log(`pages=${pages} bytes=${bytes.byteLength} ref=${data.reference}`);
  console.log(`preparedBy: ${data.preparedBy!.name} · ${data.preparedBy!.role}`);
  console.log(`summary: ${data.summary.products} products · ${data.summary.units} units · value=${data.summary.value} minor`);
  if (pages < 2) throw new Error('Expected the seed catalogue to spill onto 2+ pages');
  if (bytes.byteLength < 60_000) throw new Error('PDF suspiciously small — logos or content missing?');

  // ---- the blank stock-take sheet through the same real builder ----
  const blankDoc = await buildBlankInventorySheetPdf({
    org: data.org,
    scope: data.scope,
    reference: data.reference,
    generatedAt: data.generatedAt,
    preparedBy: data.preparedBy,
  }, logos);
  const blankOut = path.resolve(__dirname, '../download/REPENT-ENTERPRISE-Blank-Stock-Take-Sheet.pdf');
  const blankBytes = blankDoc.output('arraybuffer') as ArrayBuffer;
  fs.writeFileSync(blankOut, Buffer.from(blankBytes));
  const blankPages = blankDoc.getNumberOfPages();
  console.log('BLANK SPECIMEN generated:', blankOut);
  console.log(`pages=${blankPages} bytes=${blankBytes.byteLength}`);
  if (blankPages < 3) throw new Error('Expected the blank sheet to span 3+ pages');
  if (blankBytes.byteLength < 60_000) throw new Error('Blank PDF suspiciously small — logos or content missing?');
}

main().catch((e) => { console.error(e); process.exit(1); });
