// Repent Enterprise — template edit/delete (Task 81). Developed and Powered
// by KINGSTECH PLC.
//
// Built-ins: body/subject/name/description/isActive may be edited (the
// automated events keep resolving by code — an edited built-in IS the live
// copy), but they can never be deleted. Custom templates: full edit + delete.
import { z } from 'zod';
import { route, validate, audit, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  name: z.string().trim().min(3).max(80).optional(),
  description: z.string().trim().max(400).nullish(),
  subject: z.string().trim().max(200).nullish(),
  body: z.string().trim().min(3).max(4000).optional(),
  isActive: z.boolean().optional(),
});

export const PATCH = route({ permission: 'communication.manage_templates' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const input = validate(patchSchema, ctx.body);
  const row = await db.messageTemplate.findUnique({ where: { id } });
  if (!row || row.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Template not found.');
  if (row.isBuiltIn && input.body !== undefined && input.body.trim() === '') {
    throw new ApiError(400, 'EMPTY_BODY', 'A template body cannot be empty.');
  }

  const updated = await db.messageTemplate.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description ?? null } : {}),
      ...(input.subject !== undefined ? { subject: row.channel === 'EMAIL' ? (input.subject ?? null) : null } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.template.updated', entityType: 'MessageTemplate', entityId: id,
    meta: {
      channel: row.channel, code: row.code,
      changed: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined),
    },
  });
  return { id: updated.id };
});

export const DELETE = route({ permission: 'communication.manage_templates' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const id = ctx.params.id;
  const row = await db.messageTemplate.findUnique({ where: { id } });
  if (!row || row.orgId !== orgId) throw new ApiError(404, 'NOT_FOUND', 'Template not found.');
  if (row.isBuiltIn) throw new ApiError(400, 'BUILT_IN', 'Built-in templates cannot be deleted — deactivate them instead.');
  await db.messageTemplate.delete({ where: { id } });
  await audit({
    orgId, userId: ctx.user.id, action: 'comms.template.deleted', entityType: 'MessageTemplate', entityId: id,
    meta: { channel: row.channel, code: row.code },
  });
  return { deleted: true };
});
