// Repent Enterprise — Official Sheets data (Task 80 + follow-ups).
// One authenticated call powering the branded printable PDFs: the full ACTIVE
// catalogue with quantities on hand — org-wide for the proprietor, or scoped
// to one branch — grouped by category, with live summary figures and a
// document reference stamped in Ghana time; or, with ?empty=true, the
// lightweight payload for the BLANK stock-take sheet (org identity +
// reference only — no catalogue, no stock queries). All money is integer
// minor units.
//
// AUDIT ATTRIBUTION: both payloads carry `preparedBy` — the signed-in staff
// member (name · role) who generates the document — so the printed sheet
// names the person, never just a role like "Admin" or "Cashier".
// Developed and Powered by KINGSTECH PLC.
import { route, resolveBranchScope, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import type { StaffAttribution } from '@/lib/staff-display';
import {
  sheetReference,
  type InventorySheetData,
  type SheetGroup,
  type SheetProductRow,
  type BlankSheetData,
} from '@/components/modules/inventory-sheet-pdf';

export const GET = route({ permission: 'inventory.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const inStockOnly = sp.get('inStockOnly') === 'true';
  const branchScope = resolveBranchScope(ctx.user, sp.get('branchId'));

  // The staff member generating the document — carried onto the printed
  // sheet (Prepared by / Issued by) for the audit trail.
  const preparedBy: StaffAttribution = {
    name: ctx.user.name,
    role: ctx.user.roleName,
    email: ctx.user.email,
  };

  const org = await db.organization.findUnique({
    where: { id: orgId },
    select: {
      name: true, legalName: true, address: true, phone: true, email: true,
      currency: true, currencySymbol: true,
    },
  });
  if (!org) throw new ApiError(404, 'NOT_FOUND', 'Organization not found.');

  let scopeLabel = 'All branches & warehouses';
  if (branchScope) {
    const b = await db.branch.findUnique({ where: { id: branchScope }, select: { name: true } });
    scopeLabel = b ? `${b.name} — all its stock locations` : 'Selected branch';
  }

  // ---- blank stock-take sheet: org identity + reference, nothing else.
  //  No catalogue or stock is read — the document prints empty numbered
  //  lines to be completed by hand.
  if (sp.get('empty') === 'true') {
    const now = new Date();
    const blank: BlankSheetData = {
      org,
      scope: { label: scopeLabel },
      reference: sheetReference(now),
      generatedAt: now.toISOString(),
      preparedBy,
    };
    return blank;
  }

  // Warehouse locations carry no branchId, so they surface only in the
  // org-wide sheet — the same visibility rule as every other inventory view.
  const locationScope = { orgId, ...(branchScope ? { branchId: branchScope } : {}) };

  // Full active catalogue with its category tree.
  const products = await db.product.findMany({
    where: { orgId, isActive: true },
    select: {
      id: true, sku: true, name: true, brand: true, unit: true,
      retailPrice: true, reorderLevel: true, trackStock: true,
      category: { select: { name: true, parent: { select: { name: true } } } },
    },
    orderBy: [{ name: 'asc' }],
  });

  // Quantities on hand within scope, per product AND per variant.
  const balances = await db.inventoryBalance.groupBy({
    by: ['productId', 'variantId'],
    where: { location: locationScope },
    _sum: { quantity: true },
  });

  const selfQty = new Map<string, number>();
  const variantQty = new Map<string, number>();
  for (const b of balances) {
    const q = b._sum.quantity ?? 0;
    if (b.variantId) variantQty.set(b.variantId, (variantQty.get(b.variantId) ?? 0) + q);
    else selfQty.set(b.productId, (selfQty.get(b.productId) ?? 0) + q);
  }

  // Active variants of the catalogue (their balances may be zero — the sheet
  // shows the SKU structure of every product that has variants).
  const productIds = products.map((p) => p.id);
  const variants = productIds.length
    ? await db.productVariant.findMany({
        where: { productId: { in: productIds }, isActive: true },
        select: { id: true, productId: true, sku: true, attributes: true, priceOverride: true },
        orderBy: { sku: 'asc' },
      })
    : [];
  const variantsByProduct = new Map<string, typeof variants>();
  for (const v of variants) {
    const list = variantsByProduct.get(v.productId) ?? [];
    list.push(v);
    variantsByProduct.set(v.productId, list);
  }

  // ---- rows, grouped by top-level category ----
  const groupMap = new Map<string, SheetGroup>();
  let variantCount = 0;
  for (const p of products) {
    const total = [...balances]
      .filter((b) => b.productId === p.id)
      .reduce((t, b) => t + (b._sum.quantity ?? 0), 0);

    let variantRows = (variantsByProduct.get(p.id) ?? []).map((v) => {
      let label: string | null = null;
      try {
        const attrs = JSON.parse(v.attributes) as Record<string, unknown>;
        const parts = Object.entries(attrs)
          .filter(([, val]) => val !== null && val !== '' && val !== undefined)
          .map(([k, val]) => `${String(k).replace(/_/g, ' ')}: ${String(val)}`);
        if (parts.length) label = parts.join(' · ');
      } catch {
        label = null;
      }
      return { id: v.id, sku: v.sku, label, priceOverride: v.priceOverride, onHand: variantQty.get(v.id) ?? 0 };
    });

    // "Only items in stock": every listed row must carry stock.
    if (inStockOnly) {
      if (!p.trackStock || total <= 0) continue;
      variantRows = variantRows.filter((v) => v.onHand > 0);
    }
    variantCount += variantRows.length;

    const row: SheetProductRow = {
      id: p.id,
      sku: p.sku,
      name: p.name,
      brand: p.brand,
      unit: p.unit,
      retailPrice: p.retailPrice,
      reorderLevel: p.reorderLevel,
      trackStock: p.trackStock,
      subcategory: p.category?.parent ? p.category.name : null,
      onHand: p.trackStock ? total : null,
      variants: variantRows,
    };

    const category = p.category ? (p.category.parent?.name ?? p.category.name) : 'Uncategorised';
    const group = groupMap.get(category) ?? { category, products: [] };
    group.products.push(row);
    groupMap.set(category, group);
  }

  const groups = [...groupMap.values()]
    .map((g) => ({ category: g.category, products: g.products.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.category.localeCompare(b.category));

  // ---- live summary over exactly what the sheet will print ----
  let units = 0, value = 0, inStock = 0, lowStock = 0, outOfStock = 0, listed = 0;
  for (const g of groups) {
    for (const p of g.products) {
      listed += 1;
      if (!p.trackStock || p.onHand == null) continue;
      units += p.onHand;
      value += p.onHand * p.retailPrice;
      if (p.onHand > 0) {
        inStock += 1;
        if (p.reorderLevel > 0 && p.onHand <= p.reorderLevel) lowStock += 1;
      } else {
        outOfStock += 1;
      }
    }
  }

  const now = new Date();
  const sheet: InventorySheetData = {
    org,
    scope: { label: scopeLabel },
    reference: sheetReference(now),
    generatedAt: now.toISOString(),
    preparedBy,
    inStockOnly,
    groups,
    summary: {
      products: listed,
      units,
      value,
      categories: groups.length,
      inStock,
      lowStock,
      outOfStock,
      variants: variantCount,
    },
  };
  return sheet;
});
