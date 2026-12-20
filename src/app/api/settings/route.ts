// Repent Enterprise — organization settings bundle: org profile, config rows
// (loyalty, offline, pos, receipt, wholesale, pricing, notifications), payment
// methods and tax categories. All mutations validated + audited.
// Tax changes carry an advisory warning in the UI (verify Ghana VAT with a tax
// advisor) — the system never invents statutory rates.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

// ---- per-key config schemas (partial merges over the stored JSON) ------------
const settingSchemas: Record<string, z.ZodType> = {
  loyalty: z.object({
    enabled: z.boolean().optional(),
    earnPointsPerCedi: z.number().int().min(0).max(100).optional(),
    pointValueMinor: z.number().int().min(0).max(10000).optional(),
    minRedeemPoints: z.number().int().min(0).max(100000).optional(),
    signupBonus: z.number().int().min(0).max(100000).optional(),
  }).strict(),
  offline: z.object({
    allowOfflineCashSales: z.boolean().optional(),
    blockNonCashOffline: z.boolean().optional(),
    maxOfflineSaleValueMinor: z.number().int().min(0).max(1_000_000_000).optional(),
  }).strict(),
  pos: z.object({
    allowOversell: z.boolean().optional(),
    requireCustomerForReturn: z.boolean().optional(),
  }).strict(),
  receipt: z.object({
    showLogo: z.boolean().optional(),
    showCashier: z.boolean().optional(),
    showReturnPolicy: z.boolean().optional(),
    copies: z.number().int().min(1).max(3).optional(),
  }).strict(),
  notifications: z.object({
    smsProvider: z.string().trim().max(60).nullable().optional(),
    whatsappProvider: z.string().trim().max(60).nullable().optional(),
    emailProvider: z.string().trim().max(60).nullable().optional(),
    digitalReceiptsEnabled: z.boolean().optional(),
    // Delivery-methods system (Administration → Notifications → Delivery
    // Methods). In-app / Email toggles per business event.
    events: z.record(z.string(), z.object({ inApp: z.boolean(), email: z.boolean() })).optional(),
    emailRecipients: z.array(z.string().trim().max(190)).max(20, 'At most 20 email recipients.').optional(),
  }).strict(),
  images: z.object({
    // Active image storage provider (Settings → Image Storage).
    provider: z.enum(['DATABASE', 'VERCEL_BLOB', 'CLOUDINARY']).optional(),
  }).strict(),
  wholesale: z.object({
    requireApprovalOverMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    defaultCreditTermsDays: z.number().int().min(0).max(365).optional(),
    creditEnabled: z.boolean().optional(),
  }).strict(),
  pricing: z.object({
    promotionPrecedence: z.enum(['BEST_FOR_CUSTOMER', 'PROMOTION_FIRST']).optional(),
  }).strict(),
};

const optStr = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max, `Must be at most ${max} characters.`).nullish());

const patchSchema = z.object({
  org: z.object({
    name: z.string().trim().min(2, 'Organization name must be at least 2 characters.').max(160).optional(),
    taxInclusive: z.boolean().optional(),
    receiptFooter: optStr(300).optional(),
    address: optStr(300).optional(),
    phone: optStr(40).optional(),
    email: optStr(190).optional(),
  }).optional(),
  setting: z.object({
    key: z.string(),
    value: z.record(z.string(), z.unknown()),
  }).optional(),
  paymentMethod: z.object({
    id: z.string(),
    isActive: z.boolean().optional(),
    requiresReference: z.boolean().optional(),
  }).optional(),
  taxCategory: z.object({
    id: z.string(),
    rateBp: z.number().int('Tax rate must be an integer in basis points.').min(0, 'Tax rate cannot be negative.').max(10000, 'Tax rate cannot exceed 100%.').optional(),
    isActive: z.boolean().optional(),
    isDefault: z.boolean().optional(),
  }).optional(),
});

export const GET = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [org, settingRows, paymentMethods, taxCategories] = await Promise.all([
    db.organization.findUnique({
      where: { id: orgId },
      select: {
        name: true, legalName: true, currency: true, currencySymbol: true, taxInclusive: true,
        receiptFooter: true, address: true, phone: true, email: true, timezone: true,
      },
    }),
    db.setting.findMany({ where: { orgId } }),
    db.paymentMethod.findMany({ where: { orgId }, orderBy: { sortOrder: 'asc' } }),
    db.taxCategory.findMany({ where: { orgId }, orderBy: { name: 'asc' } }),
  ]);

  const settings: Record<string, unknown> = {};
  for (const row of settingRows) {
    try { settings[row.key] = JSON.parse(row.value); } catch { settings[row.key] = null; }
  }

  return {
    org,
    settings,
    paymentMethods: paymentMethods.map((m) => ({
      id: m.id, name: m.name, type: m.type, isActive: m.isActive,
      requiresReference: m.requiresReference, allowOffline: m.allowOffline,
      requiresVerification: m.requiresVerification, sortOrder: m.sortOrder,
    })),
    taxCategories: taxCategories.map((t) => ({
      id: t.id, name: t.name, rateBp: t.rateBp, description: t.description,
      isDefault: t.isDefault, isActive: t.isActive,
    })),
  };
});

export const PATCH = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(patchSchema, ctx.body);
  const changed: string[] = [];

  // ---------------- org profile ----------------
  if (data.org) {
    const org = await db.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new ApiError(404, 'NOT_FOUND', 'Organization not found.');
    const o = data.org;
    const orgChanged: string[] = [];
    if (o.name !== undefined && o.name !== org.name) orgChanged.push('name');
    if (o.taxInclusive !== undefined && o.taxInclusive !== org.taxInclusive) orgChanged.push('taxInclusive');
    if (o.receiptFooter !== undefined && (o.receiptFooter ?? null) !== org.receiptFooter) orgChanged.push('receiptFooter');
    if (o.address !== undefined && (o.address ?? null) !== org.address) orgChanged.push('address');
    if (o.phone !== undefined && (o.phone ?? null) !== org.phone) orgChanged.push('phone');
    if (o.email !== undefined && (o.email ?? null) !== org.email) orgChanged.push('email');
    if (orgChanged.length > 0) {
      await db.organization.update({
        where: { id: orgId },
        data: {
          ...(o.name !== undefined ? { name: o.name } : {}),
          ...(o.taxInclusive !== undefined ? { taxInclusive: o.taxInclusive } : {}),
          ...(o.receiptFooter !== undefined ? { receiptFooter: o.receiptFooter ?? null } : {}),
          ...(o.address !== undefined ? { address: o.address ?? null } : {}),
          ...(o.phone !== undefined ? { phone: o.phone ?? null } : {}),
          ...(o.email !== undefined ? { email: o.email ?? null } : {}),
        },
      });
      changed.push(...orgChanged.map((f) => `org.${f}`));
    }
  }

  // ---------------- config row ----------------
  if (data.setting) {
    const { key, value } = data.setting;
    const schema = (settingSchemas as Record<string, z.ZodTypeAny>)[key];
    if (!schema) {
      throw new ApiError(400, 'KEY_INVALID', `Unknown settings key "${key}". Allowed: ${Object.keys(settingSchemas).join(', ')}.`);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: `setting.${key}.${i.path.join('.')}`, message: i.message }));
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid settings value.', issues);
    }
    const existing = await db.setting.findUnique({ where: { orgId_key: { orgId, key } } });
    const base: Record<string, unknown> = existing
      ? (() => { try { const v = JSON.parse(existing.value); return typeof v === 'object' && v !== null ? v : {}; } catch { return {}; } })()
      : {};
    const merged = { ...base, ...(parsed.data as Record<string, unknown>) };
    // The notifications 'events' map merges PER EVENT KEY (a partial update
    // like { events: { LOW_STOCK: {...} } } must not drop other events).
    if (key === 'notifications' && (parsed.data as any).events !== undefined) {
      const baseEvents = base.events && typeof base.events === 'object' ? (base.events as Record<string, unknown>) : {};
      merged.events = { ...baseEvents, ...((parsed.data as any).events as Record<string, unknown>) };
    }
    await db.setting.upsert({
      where: { orgId_key: { orgId, key } },
      update: { value: JSON.stringify(merged) },
      create: { orgId, key, value: JSON.stringify(merged) },
    });
    changed.push(`setting.${key}`);
  }

  // ---------------- payment method ----------------
  if (data.paymentMethod) {
    const { id, isActive, requiresReference } = data.paymentMethod;
    const method = await db.paymentMethod.findUnique({ where: { id } });
    if (!method || method.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Payment method not found.');
    await db.paymentMethod.update({
      where: { id },
      data: {
        ...(isActive !== undefined ? { isActive } : {}),
        ...(requiresReference !== undefined ? { requiresReference } : {}),
      },
    });
    const parts: string[] = [];
    if (isActive !== undefined) parts.push(`isActive=${isActive}`);
    if (requiresReference !== undefined) parts.push(`requiresReference=${requiresReference}`);
    if (parts.length > 0) changed.push(`paymentMethod.${method.name} (${parts.join(', ')})`);
  }

  // ---------------- tax category ----------------
  if (data.taxCategory) {
    const { id, rateBp, isActive, isDefault } = data.taxCategory;
    const tax = await db.taxCategory.findUnique({ where: { id } });
    if (!tax || tax.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Tax category not found.');
    if (isDefault && isActive === false) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'A deactivated tax category cannot be the default.');
    }
    await db.$transaction(async (tx) => {
      if (isDefault) {
        // Exactly one default per org: move the flag off all others first.
        await tx.taxCategory.updateMany({ where: { orgId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      }
      await tx.taxCategory.update({
        where: { id },
        data: {
          ...(rateBp !== undefined ? { rateBp } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
          ...(isDefault !== undefined ? { isDefault } : {}),
        },
      });
    });
    const parts: string[] = [];
    if (rateBp !== undefined && rateBp !== tax.rateBp) parts.push(`rateBp: ${tax.rateBp}→${rateBp} (${(rateBp / 100).toFixed(2)}%)`);
    if (isActive !== undefined) parts.push(`isActive=${isActive}`);
    if (isDefault) parts.push('isDefault=true (moved from previous default)');
    if (parts.length > 0) changed.push(`taxCategory.${tax.name} (${parts.join(', ')})`);
  }

  if (changed.length === 0) {
    throw new ApiError(400, 'NOTHING_TO_UPDATE', 'No changes were supplied.');
  }

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'settings.updated',
    entityType: 'Setting',
    entityId: orgId,
    meta: { changed },
  });

  return { changed };
});
