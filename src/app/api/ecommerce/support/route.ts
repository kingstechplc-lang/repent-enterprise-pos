// Repent Enterprise — online-shop WhatsApp support settings (Task 61).
// Developed and Powered by KINGSTECH PLC.
//
// GET  (ecommerce.catalog.view)   — the floating click-to-chat configuration:
//     master switch, the prefilled message customers land in WhatsApp with,
//     and the admin-managed contact list (label + wa.me number + optional
//     per-contact message override), in the admin's chosen order.
// PUT  (ecommerce.catalog.manage) — save the whole support configuration in
//     one honest transaction: the switch, the message and the full contact
//     list (the list is small and admin-owned; a full replace keeps every
//     edit simple and auditable). Enabling requires at least one active
//     contact with a valid international wa.me number — never a dead button.
import { z } from 'zod';
import { db } from '@/lib/db';
import { route, validate, audit, ApiError } from '@/lib/api';
import { SHOP_SETTING_KEY, getShopConfig, listShopSupportContacts, DEFAULT_WHATSAPP_MESSAGE } from '@/lib/ecommerce/catalog';

const contactSchema = z.object({
  label: z.string().trim().min(1).max(60),
  // wa.me wants DIGITS ONLY in international form (e.g. 233240000000) — the
  // storefront link is built as https://wa.me/<phone>?text=…
  phone: z
    .string()
    .trim()
    .regex(/^[0-9]{8,15}$/, 'The WhatsApp number must be 8–15 digits in international form without + (e.g. 233240000000).'),
  message: z.string().trim().max(600).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

const putSchema = z.object({
  enabled: z.boolean(),
  message: z.string().trim().max(600),
  contacts: z.array(contactSchema).max(10),
});

export const GET = route({ permission: 'ecommerce.catalog.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [config, rows] = await Promise.all([
    getShopConfig(orgId),
    db.shopSupportContact.findMany({
      where: { orgId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, label: true, phone: true, message: true, isActive: true, sortOrder: true },
    }),
  ]);
  return {
    enabled: config.supportWhatsapp,
    message: config.supportWhatsappMessage,
    defaultMessage: DEFAULT_WHATSAPP_MESSAGE,
    contacts: rows,
  };
});

export const PUT = route({ permission: 'ecommerce.catalog.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(putSchema, ctx.body);

  const activeContacts = input.contacts.filter((c) => c.isActive !== false);
  if (input.enabled && activeContacts.length === 0) {
    throw new ApiError(
      400,
      'NO_ACTIVE_CONTACT',
      'Add at least one active WhatsApp contact before turning the chat button on — the storefront never shows a dead button.'
    );
  }
  const seen = new Set<string>();
  for (const c of activeContacts) {
    if (seen.has(c.phone)) {
      throw new ApiError(400, 'DUPLICATE_CONTACT', `The number ${c.phone} appears twice — each contact must be a different line.`);
    }
    seen.add(c.phone);
  }

  await db.$transaction(async (tx) => {
    // The switch + message live in the 'ecommerce' Setting JSON (the
    // established pattern) — merged, never overwritten wholesale.
    const existing = await tx.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } } });
    const base: Record<string, unknown> = existing
      ? (() => { try { const v = JSON.parse(existing.value); return v && typeof v === 'object' ? v : {}; } catch { return {}; } })()
      : {};
    await tx.setting.upsert({
      where: { orgId_key: { orgId, key: SHOP_SETTING_KEY } },
      create: {
        orgId, key: SHOP_SETTING_KEY,
        value: JSON.stringify({ ...base, supportWhatsapp: input.enabled, supportWhatsappMessage: input.message }),
      },
      update: {
        value: JSON.stringify({ ...base, supportWhatsapp: input.enabled, supportWhatsappMessage: input.message }),
      },
    });

    // The contact list is small and admin-owned — a full replace in the same
    // transaction keeps every edit atomic and simple.
    await tx.shopSupportContact.deleteMany({ where: { orgId } });
    for (let i = 0; i < input.contacts.length; i++) {
      const c = input.contacts[i];
      await tx.shopSupportContact.create({
        data: {
          orgId,
          label: c.label,
          phone: c.phone,
          message: c.message?.trim() ? c.message.trim() : null,
          isActive: c.isActive !== false,
          sortOrder: i,
        },
      });
    }
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'ecommerce.support.update',
    entityType: 'Setting',
    entityId: SHOP_SETTING_KEY,
    meta: {
      enabled: input.enabled,
      message: input.message || undefined,
      contacts: input.contacts.length,
      activeContacts: activeContacts.length,
    },
  });

  const [config, rows] = await Promise.all([
    getShopConfig(orgId),
    db.shopSupportContact.findMany({
      where: { orgId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, label: true, phone: true, message: true, isActive: true, sortOrder: true },
    }),
  ]);
  return {
    ok: true,
    message: input.enabled
      ? `WhatsApp support is live — customers chat with ${activeContacts.length} contact${activeContacts.length === 1 ? '' : 's'} from the floating button.`
      : 'WhatsApp support is off — the floating button no longer shows in the shop.',
    enabled: config.supportWhatsapp,
    shopMessage: config.supportWhatsappMessage,
    defaultMessage: DEFAULT_WHATSAPP_MESSAGE,
    contacts: rows,
  };
});
