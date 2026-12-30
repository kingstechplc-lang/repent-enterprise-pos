// Repent Enterprise — message templates API (Task 81): list (auto-seeding the
// built-ins on first visit), create custom templates, edit body/subject/state.
// Built-ins can be EDITED and deactivated but never deleted or renamed — the
// automated events resolve their copy by code. Developed and Powered by
// KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { ensureBuiltInTemplates, BUILT_IN_TEMPLATES } from '@/lib/comms/templates';
import { templatePlaceholders } from '@/lib/comms/types';

export const dynamic = 'force-dynamic';

const codeRe = /^[A-Z0-9_]{3,60}$/;

const createSchema = z.object({
  channel: z.enum(['SMS', 'EMAIL']),
  code: z.string().trim().regex(codeRe, 'Code must be UPPER_SNAKE_CASE (A-Z, digits, underscores).'),
  name: z.string().trim().min(3).max(80),
  category: z.string().trim().min(2).max(40),
  description: z.string().trim().max(400).nullish(),
  subject: z.string().trim().max(200).nullish(),
  body: z.string().trim().min(3).max(4000),
});

/** GET — the org's full template list (built-ins seeded on first visit). */
export const GET = route({ permission: 'communication.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  await ensureBuiltInTemplates(orgId);
  const rows = await db.messageTemplate.findMany({
    where: { orgId },
    orderBy: [{ channel: 'asc' }, { category: 'asc' }, { code: 'asc' }],
    select: {
      id: true, channel: true, code: true, name: true, category: true, description: true,
      subject: true, body: true, isBuiltIn: true, isActive: true, createdAt: true, updatedAt: true,
    },
  });
  return {
    items: rows.map((r) => ({ ...r, placeholders: templatePlaceholders(r.body) })),
    categories: [...new Set(rows.map((r) => r.category))],
  };
});

/** POST — create a CUSTOM template (built-ins are seeded, never POSTed). */
export const POST = route({ permission: 'communication.manage_templates' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const input = validate(createSchema, ctx.body);

  if (BUILT_IN_TEMPLATES.some((t) => t.channel === input.channel && t.code === input.code)) {
    throw new ApiError(400, 'RESERVED_CODE', 'That code belongs to a built-in template — edit the built-in instead of shadowing it.');
  }
  const existing = await db.messageTemplate.findUnique({ where: { orgId_channel_code: { orgId, channel: input.channel, code: input.code } } });
  if (existing) throw new ApiError(400, 'CODE_TAKEN', `A ${input.channel} template with code ${input.code} already exists.`);

  const row = await db.messageTemplate.create({
    data: {
      orgId,
      channel: input.channel,
      code: input.code,
      name: input.name,
      category: input.category.toUpperCase(),
      description: input.description ?? null,
      subject: input.channel === 'EMAIL' ? (input.subject ?? input.name) : null,
      body: input.body,
      isBuiltIn: false,
      isActive: true,
    },
  });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.template.created', entityType: 'MessageTemplate', entityId: row.id,
    meta: { channel: input.channel, code: input.code, name: input.name },
  });
  return { id: row.id };
});
