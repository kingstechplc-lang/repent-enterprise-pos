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
  // Task 86: REPENT ENTERPRISE is officially based in TEPA (owner-confirmed)
  // — the public site, its delivery copy and the structured data all say so.
  const org = await db.organization.create({
    data: {
      name: 'Repent Enterprise',
      legalName: 'Repent Enterprise',
      address: 'Tepa, Ashanti Region, Ghana',
      currency: 'GHS',
      currencySymbol: 'GH₵',
      taxInclusive: true,
      receiptFooter: 'Thank you for shopping with Repent Enterprise!\nGoods may be returned within 7 days with receipt.',
      timezone: 'Africa/Accra',
      setupDone: true,
    },
  });

  // ---------------- branches ----------------
  const main = await db.branch.create({ data: { orgId: org.id, code: 'MAIN', name: 'Main Branch — Shop', address: 'Main Street, Tepa', isActive: true } });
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
    // Task 85 — delegation demo accounts: the staff who own the public
    // website and the online shop. Real person names (the Task 82 rule).
    ['web@repententerprise.com', 'Akosua Asantewaa', 'Website@123', null, 'WEBSITE_MANAGER'],
    ['onlineshop@repententerprise.com', 'Kwesi Ampofo', 'Shopmgr@123', null, 'ONLINE_SHOP_MANAGER'],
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

  // ---------------- website CMS demo content (Task 83) ----------------
  // The marketing website's admin-managed content. The FAQs and testimonials
  // carry over the DESIGNED defaults the static site shipped with (so a fresh
  // seed renders the same landing page), while the posts/page demo what the
  // owner can publish. All of it is clearly DEMO material — the owner writes
  // real content in Website & Content.
  const faqSeed: Array<[string, string]> = [
    ['Where do you deliver?', 'We deliver across Ghana. Orders within Tepa and nearby communities are delivered fast and free — typically the same or next working day; regional deliveries are dispatched promptly through trusted courier partners. You can also pick up your order from our physical store free of charge.'],
    ['How can I pay for my order?', 'Pay the way that suits you: Mobile Money, debit/credit card through a secure payment gateway, or cash on delivery in serviceable areas. All online payments are processed securely — your details are never stored on our servers.'],
    ['Are your products genuine and fresh?', 'Yes. We source from authorised distributors and reputable brands, and our inventory system tracks every batch and expiry date — from rice and cooking oil to baby formula — so what leaves our shelves is always genuine, fresh and safe.'],
    ['Do you sell wholesale or in bulk?', 'Yes. Shops, schools, hospitals and institutions can order in bulk at discounted wholesale prices. Call or message us with your list and we will prepare a quotation for you.'],
    ['Can I visit your physical store?', 'Absolutely — we would love to welcome you. Visit us at our store location to shop in person, see products first-hand and get friendly advice from our team.'],
    ['How do I know my order went through?', 'After checkout you receive an order confirmation immediately on screen, and our team follows up by phone or WhatsApp to confirm delivery details. You can also review every order in your account page on the online shop.'],
  ];
  for (let i = 0; i < faqSeed.length; i++) {
    await db.siteFaq.create({ data: { orgId: org.id, question: faqSeed[i][0], answer: faqSeed[i][1], sortOrder: i, isActive: true } });
  }
  const testimonialSeed: Array<[string, string, string]> = [
    ['Ama', 'Tepa', 'I ordered our full month of provisions online — rice, oil, milk, soap — and everything arrived the next day, fresh and exactly as described. It saved me a whole day of market time.'],
    ['Efua', 'Kumasi', 'The best place to buy school books and stationery in bulk. Genuine titles, fair prices, and the team even helped me pick the right exercise books for my son’s class.'],
    ['Yaw', 'Tema', 'I buy household goods for my shop in bulk from Repent Enterprise. Wholesale prices are honest and they never miss a delivery. A very reliable partner.'],
  ];
  for (let i = 0; i < testimonialSeed.length; i++) {
    await db.siteTestimonial.create({ data: { orgId: org.id, name: testimonialSeed[i][0], area: testimonialSeed[i][1], quote: testimonialSeed[i][2], rating: 5, sortOrder: i, isActive: true } });
  }
  const days = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
  const postSeed = [
    {
      type: 'GUIDE', title: 'Back-to-school: the complete SHS book and stationery list', tags: 'back-to-school, books',
      excerpt: 'Every September the same question — what exactly does my ward need? A practical list for Ghanaian parents shopping for senior-high students, and how to buy it all in one place.',
      coverImage: '/site/cat-books.png', featured: true, publishedAt: days(2),
      author: 'Efua Boakye — Retail Supervisor',
      body: `The back-to-school rush is easier when the list is clear. Here is what a senior-high student in Ghana typically needs — and how our shop stocks all of it under one roof.

## The book list

- **Core textbooks** for the student's programme — bring the school's list and we will match the editions.
- **Exercise books** — at least two per subject, 40 leaves for notes and 80 leaves for assignments.
- A **dictionary** and, for science students, an **approved mathematical set**.

## The stationery that always runs out

Pens (buy a full box — they vanish), pencils, a 30cm ruler, mathematical instruments, and a sturdy school bag that survives the term.

## Buy right, not twice

> Bring the school's official list. We help you tick it off once — and our wholesale desk offers discounts for bulk purchases by schools and PTAs.

Everything above is in stock at our physical shop and online, with nationwide delivery before term begins.`,
    },
    {
      type: 'GUIDE', title: 'Choosing the right diaper size for your baby', tags: 'baby-care, diapers',
      excerpt: 'Leaks and blow-outs are almost always a size problem, not a brand problem. Here is how Ghanaian mothers can read the fit and move up at the right time.',
      coverImage: '/site/cat-diapers.png', featured: false, publishedAt: days(4),
      author: 'Efua Boakye — Retail Supervisor',
      body: `A diaper that fits well keeps your baby dry and comfortable around the clock. A poorly fitted one leaks — and most leaks are **fit problems**, not product problems.

## Read the fit, not just the weight

Weight ranges on the pack are a guide, not a rule. Watch these three signs instead:

- **Red marks** on the waist or thighs mean the diaper is too tight — go up a size.
- **Gaps at the legs** mean it is too loose, and leaks will follow.
- **Frequent blow-outs** at the back usually mean the size is too small.

## Move up without wasting money

When a size no longer fits, finish the current pack during the day (when you change often) and start the new size for nights — where absorbency matters most.

> Buy small packs when testing a new size; buy in bulk once the fit is right. Our shop team can help you compare brands before you commit to a carton.

## The Ghana weather factor

Heat and humidity mean babies drink more and need more absorbency at night. A size up for bedtime keeps everyone sleeping longer.`,
    },
    {
      type: 'ANNOUNCEMENT', title: 'Same-day delivery now running across Tepa & environs', tags: 'delivery, tepa',
      excerpt: 'Orders placed before 2:00 pm now reach most addresses in and around Tepa the same working day — with our usual nationwide service for the rest of Ghana.',
      coverImage: null, featured: false, publishedAt: days(9),
      author: 'Kwabena Mensah — Branch Manager',
      body: `We are excited to announce that **same-day delivery** is now running across Tepa and its surrounding communities.

- Place your order before **2:00 pm**
- Pay with Mobile Money, card, or cash on delivery
- Receive it the same working day

For regional destinations, our trusted courier partners continue to deliver promptly — same or next working day for most towns.

Questions about your area? Message us on WhatsApp and we will confirm before you order.`,
    },
    {
      type: 'POST', title: 'Why we track expiry dates on every batch', tags: 'freshness, trust',
      excerpt: 'From cooking oil and canned foods to infant formula — freshness is safety. A look inside how our inventory system keeps only what is genuinely fresh on the shelves.',
      coverImage: '/site/cat-groceries.png', featured: false, publishedAt: days(21),
      author: 'Nana Yaa Asantewaa — Inventory Officer',
      body: `From the cooking oil you fry with to the infant formula you feed a newborn — when you buy food and care products from a shop, you are trusting that shop with your family's wellbeing. We take that seriously — here is how.

## Every batch is tracked

Our inventory system records the batch and expiry date of every delivery we receive. Nothing reaches the shelf without that record.

## First-in, first-out, always

Stock rotates so the oldest fresh batch sells first. Anything approaching its date is flagged weeks ahead — never left to chance.

| What we track | What it means for you |
| --- | --- |
| Batch numbers | Full traceability back to the supplier |
| Expiry dates | Freshness checked on every shelf |
| Stock levels | The website shows real availability |

## The honest promise

If a product cannot stay fresh on our shelves, we do not sell it. That has been the rule since day one, and the system simply makes sure we keep it.`,
    },
    {
      type: 'POST', title: 'Draft: preparing our wholesale price guide (not yet live)', tags: 'wholesale',
      excerpt: 'Working draft for the upcoming bulk-order guide — internal numbers to be finalised.',
      coverImage: null, featured: false, publishedAt: null,
      author: 'Yaw Darko — Wholesale Representative',
      body: `Draft notes for the wholesale guide — do not publish until management signs off the tier numbers.

- Tier 1: 10+ units
- Tier 2: 50+ units
- Tier 3: 200+ units (carton pricing)

Still to add: delivery terms for regional bulk orders.`,
    },
    {
      type: 'POST', title: 'Scheduled demo: this post goes live by itself (demo)', tags: 'demo, scheduled',
      excerpt: 'DEMO SCHEDULED POST — rewrite or delete me. It stays hidden until its go-live time arrives, then appears on the website automatically.',
      coverImage: null, featured: false, publishedAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      status: 'SCHEDULED' as const,
      author: 'Efua Boakye — Retail Supervisor',
      body: `This is a **scheduled demo post** created by the development seed — it is not real news.

It demonstrates Task 84 scheduled publishing: the go-live time below is set two weeks from the moment the database was seeded, and the website publishes this post **by itself** at that time — nobody needs to be signed in.

- Until then it is invisible on the public blog (and excluded from the RSS feed and sitemap).
- In the POS it shows a *scheduled* badge with the go-live date in Website & Content → Posts.
- An owner can publish it immediately with the publish-now button, or take it back to draft.

Replace this demo with your real announcement — or delete it.`,
    },
  ];
  for (const p of postSeed) {
    const tags = Array.from(new Set(p.tags.split(',').map((t: string) => t.trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean))).join(', ');
    await db.sitePost.create({
      data: {
        orgId: org.id, type: p.type, title: p.title,
        slug: p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120),
        excerpt: p.excerpt, body: p.body, coverImage: p.coverImage, tags,
        authorName: p.author,
        status: (p as { status?: string }).status ?? (p.publishedAt ? 'PUBLISHED' : 'DRAFT'),
        featured: p.featured, publishedAt: p.publishedAt,
      },
    });
  }
  await db.sitePage.create({
    data: {
      orgId: org.id, title: 'About us',
      slug: 'about', navLabel: 'About us', showInNav: true, sortOrder: 10,
      status: 'PUBLISHED',
      body: `## Our story

Repent Enterprise is a family-run Ghanaian general merchant — provisions, books & stationery, mother & babycare, and household goods. What began as a single counter serving our neighbourhood has grown into a shop trusted by homes, schools and businesses across the country — without losing the personal touch.

## What we stand for

- **Genuine products only.** We buy from authorised distributors — never imitations.
- **Honest prices.** The price on the shelf is the price you pay.
- **Advice like family.** Our team helps you choose right, not spend more.

## Where we are headed

Today we serve our community in-store, online with nationwide delivery, and wholesale for shops, schools and institutions. Tomorrow, the same promise — at a bigger scale.`,
    },
  });
  await db.siteSubscriber.create({
    data: { orgId: org.id, email: 'ama.mensah@example.com', name: 'Ama Mensah', source: 'site' },
  });
  await db.siteMessage.create({
    data: {
      orgId: org.id, name: 'Adjoa Sarpong', email: 'adjoa.sarpong@example.com', phone: '024 555 0199',
      subject: 'Bulk order for a creche',
      message: 'Good afternoon. I run a creche in Dansoman and need monthly supplies of diapers and wipes for about 30 children. Could you prepare a wholesale quotation? Thank you!',
      status: 'NEW',
    },
  });

  console.log('Seed complete.');
  console.log('Login: admin@repententerprise.com / Admin@123 (DEMO — change before production use)');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => db.$disconnect());
