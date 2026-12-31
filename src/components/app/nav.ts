'use client';
// Repent Enterprise — navigation registry (permission-gated).
// Developed and Powered by KINGSTECH PLC.
import {
  LayoutDashboard, ShoppingCart, Receipt, Undo2, Package, Boxes, Layers, Truck, ClipboardList,
  Warehouse, Users, Heart, Baby, Tags, Building2, UserCog, Wallet, CreditCard, BookOpen,
  BarChart3, Bell, ScrollText, Plug, Settings, Cloud, Store, Factory, ArrowLeftRight, Scale,
  HandCoins, Gift, Sparkles, ShoppingBag, Route, Printer, ShieldCheck, Globe, Rocket,
  MessageSquare, Newspaper,
} from 'lucide-react';

export type NavItem = { key: string; label: string; icon: any; permission: string | string[]; group: string };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view', group: 'Overview' },
    ],
  },
  {
    label: 'Sales',
    items: [
      { key: 'pos', label: 'POS Terminal', icon: ShoppingCart, permission: 'pos.access', group: 'Sales' },
      { key: 'outreach', label: 'Outreach & Field Sales', icon: Route, permission: 'outreach.view', group: 'Sales' },
      { key: 'sales', label: 'Sales History', icon: Receipt, permission: 'sales.view', group: 'Sales' },
      { key: 'print-center', label: 'Receipt Print Center', icon: Printer, permission: 'sales.view', group: 'Sales' },
      { key: 'returns', label: 'Returns & Exchanges', icon: Undo2, permission: 'sales.view', group: 'Sales' },
      { key: 'payments', label: 'Registers & Cash-up', icon: CreditCard, permission: 'registers.manage', group: 'Sales' },
      { key: 'gateway-payments', label: 'Online Payments', icon: ShieldCheck, permission: 'payments.gateway.view', group: 'Sales' },
    ],
  },
  {
    label: 'Inventory',
    items: [
      { key: 'products', label: 'Products & Categories', icon: Package, permission: 'products.view', group: 'Inventory' },
      { key: 'inventory', label: 'Inventory & Stock', icon: Boxes, permission: 'inventory.view', group: 'Inventory' },
      { key: 'batches', label: 'Batches & Expiry', icon: Layers, permission: 'inventory.view', group: 'Inventory' },
      { key: 'stocktakes', label: 'Stocktaking', icon: ClipboardList, permission: 'inventory.view', group: 'Inventory' },
      { key: 'transfers', label: 'Stock Transfers', icon: ArrowLeftRight, permission: 'inventory.view', group: 'Inventory' },
    ],
  },
  {
    label: 'Warehouse',
    items: [
      { key: 'warehouses', label: 'Warehouses & Locations', icon: Warehouse, permission: 'warehouses.view', group: 'Warehouse' },
      { key: 'purchases', label: 'Purchases & Receiving', icon: Truck, permission: 'purchases.view', group: 'Warehouse' },
      { key: 'suppliers', label: 'Suppliers', icon: Store, permission: 'suppliers.view', group: 'Warehouse' },
    ],
  },
  {
    label: 'Wholesale',
    items: [
      { key: 'wholesale-orders', label: 'Wholesale Orders', icon: ClipboardList, permission: 'wholesale.orders.view', group: 'Wholesale' },
      { key: 'wholesale-customers', label: 'Wholesale Customers', icon: Users, permission: 'wholesale.customers.view', group: 'Wholesale' },
      { key: 'price-lists', label: 'Price Lists & Breaks', icon: Tags, permission: 'wholesale.prices.view', group: 'Wholesale' },
    ],
  },
  {
    label: 'Customers',
    items: [
      { key: 'customers', label: 'Customers', icon: Users, permission: 'customers.view', group: 'Customers' },
      { key: 'journeys', label: 'Mother & Baby Journey', icon: Baby, permission: 'customers.view', group: 'Customers' },
      { key: 'loyalty', label: 'Customer Loyalty', icon: Heart, permission: 'customers.view', group: 'Customers' },
    ],
  },
  {
    label: 'Marketing',
    items: [
      { key: 'promotions', label: 'Promotions & Bundles', icon: Gift, permission: 'products.view', group: 'Marketing' },
    ],
  },
  {
    label: 'Communication',
    items: [
      { key: 'communication', label: 'SMS & Email Hub', icon: MessageSquare, permission: 'communication.view', group: 'Communication' }, // Task 81 — unified SMS/email infrastructure
      { key: 'notifications', label: 'Notifications', icon: Bell, permission: 'notifications.view', group: 'Communication' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { key: 'expenses', label: 'Expenses', icon: Wallet, permission: 'expenses.view', group: 'Finance' },
      { key: 'purchase-credits', label: 'Purchase Credits', icon: HandCoins, permission: 'customers.view', group: 'Finance' }, // Task 61 — physical-shop credit accounts & receivables
      { key: 'accounting', label: 'Accounting', icon: BookOpen, permission: 'accounting.view', group: 'Finance' },
    ],
  },
  {
    label: 'Insights',
    items: [
      { key: 'reports', label: 'Reports & Analytics', icon: BarChart3, permission: 'reports.view', group: 'Insights' },
      { key: 'ai', label: 'AI Assistant', icon: Sparkles, permission: 'ai.use', group: 'Insights' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { key: 'branches', label: 'Branches', icon: Building2, permission: 'branches.view', group: 'Administration' },
      { key: 'storefronts', label: 'Storefronts & Shops', icon: ShoppingBag, permission: 'storefronts.view', group: 'Administration' },
      { key: 'ecommerce', label: 'Online Shop', icon: Globe, permission: ['ecommerce.catalog.view', 'ecommerce.orders.view'], group: 'Administration' },
      { key: 'site-content', label: 'Website & Content', icon: Newspaper, permission: 'content.view', group: 'Administration' }, // Task 83 — the public site's CMS
      { key: 'staff', label: 'Staff & Access Control', icon: UserCog, permission: 'users.view', group: 'Administration' },
      { key: 'sync', label: 'Offline & Sync', icon: Cloud, permission: 'pos.access', group: 'Administration' },
      { key: 'audit', label: 'Audit Logs', icon: ScrollText, permission: 'audit.view', group: 'Administration' },
      { key: 'integrations', label: 'Integrations', icon: Plug, permission: 'integrations.manage', group: 'Administration' },
      { key: 'go-live', label: 'Go-Live Readiness', icon: Rocket, permission: 'settings.manage', group: 'Administration' }, // Stage 9 — the owner's live launch checklist
      { key: 'settings', label: 'Settings', icon: Settings, permission: 'settings.manage', group: 'Administration' },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV.flatMap((g) => g.items);

export function findNavItem(key: string): NavItem | undefined {
  return ALL_NAV_ITEMS.find((i) => i.key === key);
}
