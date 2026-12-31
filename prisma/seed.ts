// Repent Enterprise — DEVELOPMENT SEED (explicit, non-production).
// Run: bun prisma/seed.ts   (or: bun run db:seed)
// Creates org structure, roles, chart of accounts, categories, sample catalog
// with REAL opening stock movements (traceable ledger), and demo staff accounts.
// Developed and Powered by KINGSTECH PLC.
import { PrismaClient } from '@prisma/client';
import { randomBytes, scryptSync } from 'crypto';

const db = new PrismaClient();

function hash(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}`;
}

const ACC = {
  CASH: '1000', BANK: '1010', MOMO: '1020', CARD: '1030', LOYALTY_L: '1050',
  INVENTORY: '1100', AR: '1200', AP: '2000', TAX: '2100', EQUITY: '3000',
  REVENUE: '4000', RETURNS: '4100', COGS: '5000', WRITE_OFF: '5100',
  SALARIES: '6000', RENT: '6010', UTILITIES: '6020', TRANSPORT: '6030',
  MAINTENANCE: '6040', MARKETING: '6050', OTHER_EXP: '6900', LOYALTY_EXP: '6950',
};

async function main() {
  const existing = await db.organization.findFirst();
  if (existing && !process.argv.includes('--force')) {
    console.log('Organization already exists. Seed is development-only and idempotent. Use --force to reseed (destroys data).');
    return;
  }
  if (existing && process.argv.includes('--force')) {
    console.log('--force not supported against existing data for safety. Reset manually if needed.');
    return;
  }

  // ---------------- organization ----------------
  const org = await db.organization.create({
    data: {
      name: 'Repent Enterprise',
      legalName: 'Repent Enterprise',
      currency: 'GHS',
      currencySymbol: 'GH₵',
      taxInclusive: true,
      receiptFooter: 'Thank you for shopping with Repent Enterprise!\nGoods may be returned within 7 days with receipt.',
      timezone: 'Africa/Accra',
      setupDone: true,
    },
  });

  // ---------------- branches ----------------
  const main = await db.branch.create({ data: { orgId: org.id, code: 'MAIN', name: 'Main Branch — Shop', address: 'Main Street', isActive: true } });
  const kasoa = await db.branch.create({ data: { orgId: org.id, code: 'KASOA', name: 'Kasoa Branch', address: 'Kasoa Market Road', isActive: true } });

  // ---------------- warehouses & stock locations ----------------
  const centralWh = await db.warehouse.create({
    data: { orgId: org.id, code: 'CW-01', name: 'Central Warehouse', type: 'CENTRAL', address: 'Industrial Area', isActive: true },
  });
  const locMain = await db.stockLocation.create({ data: { orgId: org.id, branchId: main.id, code: 'SL-MAIN', name: 'Main Shop Floor', type: 'SALES_FLOOR' } });
  const locKasoa = await db.stockLocation.create({ data: { orgId: org.id, branchId: kasoa.id, code: 'SL-KASOA', name: 'Kasoa Shop Floor', type: 'SALES_FLOOR' } });
  const locRecv = await db.stockLocation.create({ data: { orgId: org.id, warehouseId: centralWh.id, code: 'CW-RECV', name: 'Receiving Bay', type: 'RECEIVING' } });
  const locBulk = await db.stockLocation.create({ data: { orgId: org.id, warehouseId: centralWh.id, code: 'CW-A1', name: 'Aisle A — Bulk Storage', type: 'STORAGE' } });
  await db.stockLocation.create({ data: { orgId: org.id, warehouseId: centralWh.id, code: 'CW-PICK', name: 'Picking & Packing', type: 'PICKING' } });
  await db.stockLocation.create({ data: { orgId: org.id, warehouseId: centralWh.id, code: 'CW-DISP', name: 'Dispatch Bay', type: 'DISPATCH' } });

  // ---------------- roles & permissions ----------------
  const { ROLE_DEFAULTS } = await import('../src/lib/permissions');
  const roles: Record<string, string> = {};
  for (const [name, def] of Object.entries(ROLE_DEFAULTS)) {
    const role = await db.role.create({
      data: {
        name,
        description: def.description,
        isSystem: true,
        permissions: { create: def.permissions.map((p) => ({ permission: p })) },
      },
    });
    roles[name] = role.id;
  }

  // ---------------- staff (DEMO accounts — change passwords before real use) ----------------
  // Staff carry REAL PERSON NAMES, never role words ("Admin", "Cashier"):
  // receipts, official sheets and audit records must name the person, so the
  // demo data models the owner's audit rule from the start. Emails,
  // passwords and roles are unchanged — only the display names are real.
  const staff: Array<[string, string, string, string | null, string]> = [
    ['admin@repententerprise.com', 'Efua Boakye', 'Admin@123', null, 'SUPER_ADMIN'],
    ['manager@repententerprise.com', 'Kwabena Mensah', 'Manager@123', main.id, 'BRANCH_MANAGER'],
    ['cashier@repententerprise.com', 'Abena Owusu', 'Cashier@123', main.id, 'CASHIER'],
    ['inventory@repententerprise.com', 'Nana Yaa Asantewaa', 'Stock@123', null, 'INVENTORY_OFFICER'],
    ['warehouse@repententerprise.com', 'Kofi Boateng', 'Store@123', null, 'WAREHOUSE_MANAGER'],
    ['wholesale@repententerprise.com', 'Ama Serwaa', 'Sales@123', null, 'WHOLESALE_REP'],
    ['accounts@repententerprise.com', 'Yaw Darko', 'Books@123', null, 'ACCOUNTANT'],
  ];
  const adminUser = await db.user.create({
    data: { orgId: org.id, email: staff[0][0], name: staff[0][1], passwordHash: hash(staff[0][2]), isSuperAdmin: true, roleId: roles.SUPER_ADMIN, branchId: null },
  });
  for (const [email, name, pwd, branchId, role] of staff.slice(1)) {
    await db.user.create({
      data: { orgId: org.id, email, name, passwordHash: hash(pwd), roleId: roles[role], branchId },
    });
  }

  // ---------------- chart of accounts ----------------
  const accountDefs: Array<[string, string, string, boolean]> = [
    [ACC.CASH, 'Cash on Hand', 'ASSET', true],
    [ACC.BANK, 'Bank Account', 'ASSET', true],
    [ACC.MOMO, 'Mobile Money Clearing', 'ASSET', true],
    [ACC.CARD, 'Card Payments Clearing', 'ASSET', true],
    [ACC.LOYALTY_L, 'Loyalty Points Liability', 'LIABILITY', true],
    [ACC.INVENTORY, 'Inventory', 'ASSET', true],
    [ACC.AR, 'Accounts Receivable', 'ASSET', true],
    [ACC.AP, 'Accounts Payable', 'LIABILITY', true],
    [ACC.TAX, 'Tax Payable', 'LIABILITY', true],
    [ACC.EQUITY, "Owner's Equity", 'EQUITY', true],
    [ACC.REVENUE, 'Sales Revenue', 'REVENUE', true],
    [ACC.RETURNS, 'Sales Returns (contra)', 'REVENUE', true],
    [ACC.COGS, 'Cost of Goods Sold', 'EXPENSE', true],
    [ACC.WRITE_OFF, 'Inventory Write-offs', 'EXPENSE', true],
    [ACC.SALARIES, 'Salaries & Wages', 'EXPENSE', false],
    [ACC.RENT, 'Rent', 'EXPENSE', false],
    [ACC.UTILITIES, 'Utilities', 'EXPENSE', false],
    [ACC.TRANSPORT, 'Transport & Fuel', 'EXPENSE', false],
    [ACC.MAINTENANCE, 'Maintenance & Repairs', 'EXPENSE', false],
    [ACC.MARKETING, 'Marketing', 'EXPENSE', false],
    [ACC.OTHER_EXP, 'Other Expenses', 'EXPENSE', false],
    [ACC.LOYALTY_EXP, 'Loyalty Expense', 'EXPENSE', true],
  ];
  const accounts: Record<string, string> = {};
  for (const [code, name, type, isSystem] of accountDefs) {
    const a = await db.account.create({ data: { orgId: org.id, code, name, type, isSystem } });
    accounts[code] = a.id;
  }

  // ---------------- tax categories ----------------
  const taxDefault = await db.taxCategory.create({ data: { orgId: org.id, name: 'Exempt (0%)', rateBp: 0, isDefault: true, description: 'Default until configured by management. Set the actual VAT rate in Settings → Tax after verification.' } });
  await db.taxCategory.create({ data: { orgId: org.id, name: 'Zero-Rated (0%)', rateBp: 0 } });
  await db.taxCategory.create({ data: { orgId: org.id, name: 'Standard Rate (configure VAT)', rateBp: 0, description: 'Set the verified Ghana VAT rate in Settings before use.' } });

  // ---------------- payment methods ----------------
  const pmDefs: Array<{ name: string; type: string; accCode: string; reqRef: boolean; allowOff: boolean; reqVerify: boolean }> = [
    { name: 'Cash', type: 'CASH', accCode: ACC.CASH, reqRef: false, allowOff: false, reqVerify: false },
    { name: 'Card', type: 'CARD', accCode: ACC.CARD, reqRef: true, allowOff: false, reqVerify: true },
    { name: 'Mobile Money', type: 'MOMO', accCode: ACC.MOMO, reqRef: true, allowOff: false, reqVerify: true },
    { name: 'Bank Transfer', type: 'BANK', accCode: ACC.BANK, reqRef: true, allowOff: false, reqVerify: true },
  ];
  let so = 0;
  for (const { name, type, accCode, reqRef, allowOff, reqVerify } of pmDefs) {
    await db.paymentMethod.create({
      data: { orgId: org.id, name, type, accountId: accounts[accCode], requiresReference: reqRef, allowOffline: allowOff, requiresVerification: reqVerify, sortOrder: so++ },
    });
  }

  // ---------------- expense categories ----------------
  const expCats: Array<[string, string]> = [
    ['Salaries & Wages', ACC.SALARIES], ['Rent', ACC.RENT], ['Utilities', ACC.UTILITIES],
    ['Transport & Fuel', ACC.TRANSPORT], ['Maintenance & Repairs', ACC.MAINTENANCE],
    ['Marketing', ACC.MARKETING], ['Other', ACC.OTHER_EXP],
  ];
  for (const [name, acc] of expCats) {
    await db.expenseCategory.create({ data: { orgId: org.id, name, accountId: accounts[acc] } });
  }

  // ---------------- registers ----------------
  await db.register.create({ data: { orgId: org.id, branchId: main.id, name: 'Main Register 1' } });
  await db.register.create({ data: { orgId: org.id, branchId: kasoa.id, name: 'Kasoa Register 1' } });

  // ---------------- categories ----------------
  const catDefs = ['Provisions', 'Books & Stationery', 'Mother & Babycare', 'Antenatal & Postnatal'];
  const subcats: Record<string, string[]> = {
    Provisions: ['Rice & Grains', 'Cooking Oil', 'Beverages', 'Canned & Packaged Foods', 'Household Essentials'],
    'Books & Stationery': ['Textbooks', 'Exercise Books', 'Pens & Pencils', 'Office Supplies'],
    'Mother & Babycare': ['Diapers', 'Baby Clothing', 'Feeding Products', 'Bathing & Hygiene', 'Baby Equipment'],
    'Antenatal & Postnatal': ['Maternity Essentials', 'Postnatal Care', 'Breastfeeding Accessories', 'Newborn Essentials'],
  };
  const catIds: Record<string, string> = {};
  for (const parentName of catDefs) {
    const parent = await db.category.create({ data: { orgId: org.id, name: parentName, sortOrder: 0 } });
    catIds[parentName] = parent.id;
    let i = 0;
    for (const sub of subcats[parentName]) {
      const c = await db.category.create({ data: { orgId: org.id, parentId: parent.id, name: sub, sortOrder: i++ } });
      catIds[sub] = c.id;
    }
  }

  // ---------------- products (sample catalog — replace with real catalog) ----------------
  type P = {
    sku: string; name: string; cat: string; cost: number; retail: number; wholesale?: number;
    brand?: string; unit?: string; batches?: boolean; book?: any; baby?: any; barcode?: string;
    stock: [number, number]; // [shop floor qty, warehouse qty]
    reorder?: number;
  };
  const products: P[] = [
    { sku: 'PROV-RICE-5', name: 'Perfume Rice 5kg', cat: 'Rice & Grains', cost: 9500, retail: 12000, wholesale: 11500, brand: 'Royal Feast', unit: 'bag', stock: [30, 120], reorder: 10, barcode: '6001234000015' },
    { sku: 'PROV-RICE-25', name: 'Perfume Rice 25kg', cat: 'Rice & Grains', cost: 46000, retail: 52000, wholesale: 49500, brand: 'Royal Feast', unit: 'bag', stock: [8, 60], reorder: 5 },
    { sku: 'PROV-OIL-5L', name: 'Frytol Cooking Oil 5L', cat: 'Cooking Oil', cost: 12000, retail: 14500, wholesale: 13800, brand: 'Frytol', unit: 'bottle', stock: [15, 70], reorder: 6 },
    { sku: 'PROV-MILO-400', name: 'Milo Tin 400g', cat: 'Beverages', cost: 4600, retail: 5500, wholesale: 5100, brand: 'Milo', unit: 'tin', batches: true, stock: [24, 90], reorder: 10 },
    { sku: 'PROV-MILK-160', name: 'Ideal Evaporated Milk 160g', cat: 'Canned & Packaged Foods', cost: 650, retail: 800, wholesale: 740, brand: 'Ideal', unit: 'tin', batches: true, stock: [48, 200], reorder: 20 },
    { sku: 'PROV-TOM-210', name: 'Gino Tomato Paste 210g', cat: 'Canned & Packaged Foods', cost: 780, retail: 1000, wholesale: 920, brand: 'Gino', unit: 'tin', batches: true, stock: [60, 240], reorder: 24 },
    { sku: 'PROV-SUGAR-1', name: 'Sugar 1kg', cat: 'Household Essentials', cost: 1450, retail: 1800, wholesale: 1700, unit: 'pack', stock: [40, 150], reorder: 15 },
    { sku: 'PROV-SOAP', name: 'Key Soap Multipurpose Bar', cat: 'Household Essentials', cost: 380, retail: 500, wholesale: 450, brand: 'Key Soap', unit: 'bar', stock: [100, 400], reorder: 40 },
    { sku: 'PROV-LIPTON', name: 'Lipton Yellow Label 50s', cat: 'Beverages', cost: 2600, retail: 3200, wholesale: 3000, brand: 'Lipton', unit: 'box', stock: [20, 80], reorder: 8 },
    { sku: 'BK-EB40', name: 'Exercise Book 40 Leaves', cat: 'Exercise Books', cost: 200, retail: 300, wholesale: 270, unit: 'book', stock: [200, 1000], reorder: 100 },
    { sku: 'BK-PEN-BLUE', name: 'BIC Pen Blue', cat: 'Pens & Pencils', cost: 90, retail: 150, wholesale: 130, brand: 'BIC', unit: 'pen', stock: [300, 1500], reorder: 100 },
    { sku: 'BK-RULER-30', name: 'Ruler 30cm', cat: 'Office Supplies', cost: 120, retail: 200, wholesale: 180, unit: 'pcs', stock: [80, 300], reorder: 30 },
    { sku: 'BK-MATH-SHS', name: 'Core Mathematics for SHS', cat: 'Textbooks', cost: 6800, retail: 8500, wholesale: 8000, unit: 'book', stock: [12, 40], reorder: 6, book: { isbn13: '9789964951256', author: 'Christian Akrong Hesse', publisher: 'Best Books', edition: '1st', publicationYear: '2018', language: 'English' } },
    { sku: 'BK-DICT', name: 'Oxford Advanced Learner Dictionary', cat: 'Textbooks', cost: 9500, retail: 12000, wholesale: 11200, brand: 'Oxford', unit: 'book', stock: [6, 20], reorder: 4, book: { isbn13: '9780194001318', author: 'Oxford Press', publisher: 'Oxford University Press', edition: '10th', publicationYear: '2020', language: 'English' } },
    { sku: 'BABY-DIAPER-S3', name: 'Baby Diapers Size 3 (42 pcs)', cat: 'Diapers', cost: 11000, retail: 13500, wholesale: 12900, unit: 'pack', batches: true, stock: [18, 80], reorder: 8, baby: { sizeLabel: 'Size 3 (7–12 kg)', ageRange: 'Infant' } },
    { sku: 'BABY-WIPES-80', name: 'Baby Wipes 80s', cat: 'Bathing & Hygiene', cost: 1700, retail: 2200, wholesale: 2050, unit: 'pack', batches: true, stock: [30, 120], reorder: 12, baby: { ageRange: 'Infant' } },
    { sku: 'BABY-BOTTLE-250', name: 'Feeding Bottle 250ml', cat: 'Feeding Products', cost: 2600, retail: 3500, wholesale: 3200, unit: 'pcs', stock: [15, 60], reorder: 6, baby: { ageRange: '0–12 months' } },
    { sku: 'BABY-LOTION-200', name: 'Baby Lotion 200ml', cat: 'Bathing & Hygiene', cost: 2100, retail: 2800, wholesale: 2600, unit: 'bottle', batches: true, stock: [20, 80], reorder: 8, baby: { ageRange: 'Infant' } },
    { sku: 'BABY-BATHTUB', name: 'Baby Bathtub', cat: 'Baby Equipment', cost: 7000, retail: 9500, wholesale: 8900, unit: 'pcs', stock: [5, 20], reorder: 3, baby: { ageRange: '0–24 months' } },
    { sku: 'BABY-SOCKS', name: 'Baby Socks (3-Pack)', cat: 'Baby Clothing', cost: 700, retail: 1200, wholesale: 1050, unit: 'pack', stock: [25, 100], reorder: 10, baby: { sizeLabel: '0–12 months' } },
    { sku: 'MAT-PADS-10', name: 'Maternity Pads 10s', cat: 'Maternity Essentials', cost: 2100, retail: 2800, wholesale: 2600, unit: 'pack', batches: true, stock: [20, 90], reorder: 8, baby: { stageTag: 'antenatal' } },
    { sku: 'MAT-BRA', name: 'Nursing Bra', cat: 'Maternity Essentials', cost: 6200, retail: 8500, wholesale: 7900, unit: 'pcs', stock: [10, 40], reorder: 4, baby: { sizeLabel: 'Assorted', stageTag: 'antenatal' } },
    { sku: 'MAT-PUMP', name: 'Manual Breast Pump', cat: 'Breastfeeding Accessories', cost: 11500, retail: 15000, wholesale: 14000, unit: 'pcs', stock: [6, 24], reorder: 3, baby: { stageTag: 'postnatal' } },
    { sku: 'MAT-CEREAL-400', name: 'Baby Cereal 400g', cat: 'Newborn Essentials', cost: 3300, retail: 4200, wholesale: 3950, unit: 'tin', batches: true, stock: [16, 70], reorder: 8, baby: { ageRange: '6+ months', stageTag: 'infant' } },
  ];

  const today = new Date();
  const inMonths = (m: number) => new Date(today.getFullYear(), today.getMonth() + m, today.getDate());
  let batchSeq = 1;

  for (const p of products) {
    const created = await db.product.create({
      data: {
        orgId: org.id,
        categoryId: catIds[p.cat],
        sku: p.sku,
        barcode: p.barcode ?? null,
        name: p.name,
        brand: p.brand ?? null,
        unit: p.unit ?? 'pcs',
        costPrice: p.cost,
        retailPrice: p.retail,
        wholesalePrice: p.wholesale ?? null,
        taxCategoryId: taxDefault.id,
        trackStock: true,
        trackBatches: !!p.batches,
        reorderLevel: p.reorder ?? 0,
        isActive: true,
        ...(p.book ?? {}),
        ...(p.baby ?? {}),
      },
    });

    // Opening stock movements at shop floor + central warehouse (traceable ledger)
    const mkStock = async (locId: string, qty: number) => {
      if (qty <= 0) return;
      let batchId: string | null = null;
      if (p.batches) {
        const b = await db.stockBatch.create({
          data: {
            productId: created.id,
            locationId: locId,
            batchNumber: `B${String(batchSeq++).padStart(4, '0')}`,
            expiryDate: inMonths(batchSeq % 2 === 0 ? 18 : 8), // staggered realistic expiries
            qtyRemaining: qty,
            status: 'ACTIVE',
            costPrice: p.cost,
          },
        });
        batchId = b.id;
      }
      const existingBal = await db.inventoryBalance.findFirst({ where: { productId: created.id, locationId: locId } });
      const before = existingBal?.quantity ?? 0;
      if (existingBal) {
        await db.inventoryBalance.update({ where: { id: existingBal.id }, data: { quantity: before + qty } });
      } else {
        await db.inventoryBalance.create({ data: { productId: created.id, locationId: locId, quantity: qty } });
      }
      await db.stockMovement.create({
        data: {
          productId: created.id, locationId: locId, batchId, type: 'OPENING',
          quantity: qty, balanceAfter: before + qty, reason: 'Initial stock load (seed)',
          userId: adminUser.id,
        },
      });
    };
    await mkStock(locMain.id, p.stock[0]);
    await mkStock(locKasoa.id, Math.max(2, Math.floor(p.stock[0] / 3)));
    await mkStock(locBulk.id, p.stock[1]);
  }

  // Opening balance journal: Dr Inventory, Cr Owner's Equity
  let openingValue = 0;
  for (const p of products) {
    const total = p.stock[0] + Math.max(2, Math.floor(p.stock[0] / 3)) + p.stock[1];
    openingValue += total * p.cost;
  }
  await db.journalEntry.create({
    data: {
      orgId: org.id,
      entryDate: new Date(),
      memo: 'Opening balances — initial stock load',
      source: 'SYSTEM',
      createdBy: adminUser.id,
      lines: {
        create: [
          { accountId: accounts[ACC.INVENTORY], debit: openingValue, memo: 'Opening inventory' },
          { accountId: accounts[ACC.EQUITY], credit: openingValue, memo: "Owner's contribution" },
        ],
      },
    },
  });

  // ---------------- wholesale price list with quantity breaks ----------------
  const pl = await db.priceList.create({
    data: { orgId: org.id, name: 'Wholesale Default', type: 'WHOLESALE', isDefault: true, description: 'Default wholesale tier with volume breaks' },
  });
  const breaks: Array<[string, number, number]> = [
    ['PROV-RICE-5', 1, 11500], ['PROV-RICE-5', 10, 11000],
    ['PROV-OIL-5L', 1, 13800], ['PROV-OIL-5L', 12, 13300],
    ['BK-EB40', 1, 270], ['BK-EB40', 50, 250], ['BK-EB40', 200, 235],
    ['BABY-DIAPER-S3', 1, 12900], ['BABY-DIAPER-S3', 10, 12400],
    ['PROV-SOAP', 1, 450], ['PROV-SOAP', 100, 420], ['PROV-SOAP', 400, 400],
  ];
  for (const [sku, minQty, price] of breaks) {
    const prod = await db.product.findFirst({ where: { orgId: org.id, sku } });
    if (prod) await db.priceRule.create({ data: { priceListId: pl.id, productId: prod.id, minQty, unitPrice: price } });
  }

  // ---------------- settings ----------------
  const settings: Array<[string, any]> = [
    ['loyalty', { enabled: true, earnPointsPerCedi: 1, pointValueMinor: 5, minRedeemPoints: 100, signupBonus: 0 }],
    ['offline', { allowOfflineCashSales: true, blockNonCashOffline: true, maxOfflineSaleValueMinor: 500000 }],
    ['receipt', { showLogo: false, showCashier: true, showReturnPolicy: true, copies: 1 }],
    ['pos', { allowOversell: false, requireCustomerForReturn: true }],
    ['notifications', { smsProvider: null, whatsappProvider: null, emailProvider: null, digitalReceiptsEnabled: false }],
    ['wholesale', { requireApprovalOverMinor: 1000000, defaultCreditTermsDays: 30, creditEnabled: false }],
    ['pricing', { promotionPrecedence: 'BEST_FOR_CUSTOMER' }],
  ];
  for (const [key, value] of settings) {
    await db.setting.create({ data: { orgId: org.id, key, value: JSON.stringify(value) } });
  }

  // ---------------- welcome notification ----------------
  await db.notification.create({
    data: {
      orgId: org.id,
      title: 'Welcome to Repent Enterprise POS',
      body: 'System initialized with sample catalog data. Configure tax rates, receipt details and payment providers in Settings before production use.',
      type: 'INFO',
    },
  });

  console.log('Seed complete.');
  console.log('Login: admin@repententerprise.com / Admin@123 (DEMO — change before production use)');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => db.$disconnect());
