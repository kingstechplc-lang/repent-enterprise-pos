// First-run setup wizard. ONLY functions when no users exist (locked after).
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { hashPassword, createSession, sessionCookieOptions, SESSION_COOKIE } from '@/lib/auth';
import { ROLE_DEFAULTS, PERMISSIONS } from '@/lib/permissions';
import { db } from '@/lib/db';
import { NextResponse } from 'next/server';

const schema = z.object({
  orgName: z.string().min(2).max(120),
  adminName: z.string().min(2).max(120),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(8, 'Password must be at least 8 characters'),
  branchName: z.string().min(2).max(120),
  currency: z.string().default('GHS'),
  taxInclusive: z.boolean().default(true),
});

const ACC_DEFS: Array<[string, string, string]> = [
  ['1000', 'Cash on Hand', 'ASSET'], ['1010', 'Bank Account', 'ASSET'],
  ['1020', 'Mobile Money Clearing', 'ASSET'], ['1030', 'Card Payments Clearing', 'ASSET'],
  ['1050', 'Loyalty Points Liability', 'LIABILITY'], ['1100', 'Inventory', 'ASSET'],
  ['1200', 'Accounts Receivable', 'ASSET'], ['2000', 'Accounts Payable', 'LIABILITY'],
  ['2100', 'Tax Payable', 'LIABILITY'], ['3000', "Owner's Equity", 'EQUITY'],
  ['4000', 'Sales Revenue', 'REVENUE'], ['4100', 'Sales Returns (contra)', 'REVENUE'],
  ['5000', 'Cost of Goods Sold', 'EXPENSE'], ['5100', 'Inventory Write-offs', 'EXPENSE'],
  ['6000', 'Salaries & Wages', 'EXPENSE'], ['6010', 'Rent', 'EXPENSE'], ['6020', 'Utilities', 'EXPENSE'],
  ['6030', 'Transport & Fuel', 'EXPENSE'], ['6040', 'Maintenance & Repairs', 'EXPENSE'],
  ['6050', 'Marketing', 'EXPENSE'], ['6900', 'Other Expenses', 'EXPENSE'], ['6950', 'Loyalty Expense', 'EXPENSE'],
];

export const POST = route({ public: true }, async (ctx) => {
  const userCount = await db.user.count();
  if (userCount > 0) {
    throw new ApiError(403, 'SETUP_LOCKED', 'Initial setup has already been completed. Ask an administrator to create your account.');
  }
  const input = validate(schema, ctx.body);

  const result = await db.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: {
        name: input.orgName,
        currency: input.currency || 'GHS',
        currencySymbol: input.currency === 'GHS' ? 'GH₵' : input.currency,
        taxInclusive: input.taxInclusive,
        timezone: 'Africa/Accra',
        setupDone: true,
      },
    });
    const branch = await tx.branch.create({ data: { orgId: org.id, code: 'MAIN', name: input.branchName, isActive: true } });
    await tx.stockLocation.create({ data: { orgId: org.id, branchId: branch.id, code: 'SL-MAIN', name: 'Main Shop Floor', type: 'SALES_FLOOR' } });
    await tx.register.create({ data: { orgId: org.id, branchId: branch.id, name: 'Register 1' } });

    // Roles + permissions
    const roles: Record<string, string> = {};
    for (const [name, def] of Object.entries(ROLE_DEFAULTS)) {
      const role = await tx.role.create({
        data: { name, description: def.description, isSystem: true, permissions: { create: def.permissions.map((p) => ({ permission: p })) } },
      });
      roles[name] = role.id;
    }

    // Admin
    const admin = await tx.user.create({
      data: {
        orgId: org.id,
        email: input.adminEmail.toLowerCase(),
        name: input.adminName,
        passwordHash: hashPassword(input.adminPassword),
        isSuperAdmin: true,
        roleId: roles.SUPER_ADMIN,
      },
    });

    // Chart of accounts
    const accounts: Record<string, string> = {};
    for (const [code, name, type] of ACC_DEFS) {
      const a = await tx.account.create({ data: { orgId: org.id, code, name, type, isSystem: true } });
      accounts[code] = a.id;
    }
    await tx.expenseCategory.create({ data: { orgId: org.id, name: 'Other', accountId: accounts['6900'] } });

    // Tax categories — rates must be configured and verified by management before use
    await tx.taxCategory.create({ data: { orgId: org.id, name: 'Exempt (0%)', rateBp: 0, isDefault: true } });
    await tx.taxCategory.create({ data: { orgId: org.id, name: 'Zero-Rated (0%)', rateBp: 0 } });
    await tx.taxCategory.create({ data: { orgId: org.id, name: 'Standard Rate (configure VAT)', rateBp: 0 } });

    // Payment methods (cash active; card/momo/bank recorded against clearing accounts,
    // pending statement reconciliation until a real provider is configured)
    await tx.paymentMethod.create({ data: { orgId: org.id, name: 'Cash', type: 'CASH', accountId: accounts['1000'], allowOffline: true, sortOrder: 0 } });
    await tx.paymentMethod.create({ data: { orgId: org.id, name: 'Card', type: 'CARD', accountId: accounts['1030'], requiresReference: true, requiresVerification: true, sortOrder: 1 } });
    await tx.paymentMethod.create({ data: { orgId: org.id, name: 'Mobile Money', type: 'MOMO', accountId: accounts['1020'], requiresReference: true, requiresVerification: true, sortOrder: 2 } });
    await tx.paymentMethod.create({ data: { orgId: org.id, name: 'Bank Transfer', type: 'BANK', accountId: accounts['1010'], requiresReference: true, requiresVerification: true, sortOrder: 3 } });

    await tx.setting.create({ data: { orgId: org.id, key: 'loyalty', value: JSON.stringify({ enabled: false, earnPointsPerCedi: 1, pointValueMinor: 5, minRedeemPoints: 100, signupBonus: 0 }) } });
    await tx.setting.create({ data: { orgId: org.id, key: 'offline', value: JSON.stringify({ allowOfflineCashSales: true, blockNonCashOffline: true, maxOfflineSaleValueMinor: 500000 }) } });
    await tx.setting.create({ data: { orgId: org.id, key: 'wholesale', value: JSON.stringify({ requireApprovalOverMinor: 1000000, defaultCreditTermsDays: 30, creditEnabled: false }) } });

    return { org, admin };
  });

  await audit({ orgId: result.org.id, userId: result.admin.id, action: 'setup.completed', entityType: 'Organization', entityId: result.org.id });

  const token = await createSession(result.admin.id, ctx.ip, ctx.req.headers.get('user-agent') ?? undefined);
  const res = NextResponse.json({ ok: true, data: { completed: true } });
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
});
