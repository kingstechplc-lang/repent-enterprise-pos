// Repent Enterprise — AI model registry detail API (Task 75): edit a model's
// spec, switch the org default, activate/deactivate, delete.
// Default-model semantics (enforced here, mirrored in the UI):
//   - "Set default" atomically moves the badge; the target must be active.
//   - The default cannot be switched OFF — point the default elsewhere first.
//   - Deleting the default promotes the most recent other ACTIVE model
//     automatically (reported back to the UI so the toast can say so).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { aiModelDto } from '@/lib/ai/models';

async function loadOwned(orgId: string, id: string) {
  const model = await db.aiModel.findUnique({ where: { id } });
  if (!model || model.orgId !== orgId) {
    throw new ApiError(404, 'NOT_FOUND', 'Model not found.');
  }
  return model;
}

const patchSchema = z.object({
  code: z.string().trim().min(2, 'Model code is too short.').max(120).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/, 'Model code looks invalid — e.g. openai/gpt-oss-20b').optional(),
  displayName: z.string().trim().min(1, 'Display name is required.').max(80, 'Display name is too long (max 80 characters).').optional(),
  description: z.string().trim().max(1000, 'Description is too long.').nullish(),
  pricingType: z.string().trim().max(60, 'Pricing type is too long.').optional(),
  inputPriceUsd: z.number().min(0).max(10_000).nullish(),
  outputPriceUsd: z.number().min(0).max(10_000).nullish(),
  temperature: z.number().min(0, 'Temperature is 0–2.').max(2, 'Temperature is 0–2.').optional(),
  temperatureNote: z.string().trim().max(160, 'Temperature note is too long.').nullish(),
  maxTokens: z.number().int('Max tokens must be a whole number.').min(64, 'Max tokens must be at least 64.').max(200_000, 'Max tokens is too high.').optional(),
  maxTokensNote: z.string().trim().max(200, 'Max tokens note is too long.').nullish(),
  contextWindow: z.number().int('Context window must be a whole number.').min(1024, 'Context window must be at least 1024.').max(10_000_000, 'Context window is too high.').optional(),
  capabilities: z.string().trim().max(400, 'Capabilities list is too long.').nullish(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

export const PATCH = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const model = await loadOwned(orgId, ctx.params.id);
  const f = validate(patchSchema, ctx.body);

  // Rule: the default model cannot be deactivated — the org would be left
  // with a default nobody can chat on. Point the default elsewhere first.
  if (f.isActive === false && model.isDefault) {
    throw new ApiError(
      400,
      'DEFAULT_MODEL_INACTIVE',
      `“${model.displayName}” is the default model. Set another model as the default first (or delete this one — the default then moves automatically).`
    );
  }
  // Rule: a switched-off model cannot become the default — switch it on first.
  if (f.isDefault === true && f.isActive !== true && !model.isActive) {
    throw new ApiError(400, 'DEFAULT_MODEL_INACTIVE', `“${model.displayName}” is switched off. Switch it on first, then make it the default.`);
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      if (f.isDefault === true) {
        await tx.aiModel.updateMany({ where: { orgId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.aiModel.update({
        where: { id: model.id },
        data: {
          ...(f.code !== undefined ? { code: f.code } : {}),
          ...(f.displayName !== undefined ? { displayName: f.displayName } : {}),
          ...(f.description !== undefined ? { description: f.description ?? null } : {}),
          ...(f.pricingType !== undefined ? { pricingType: f.pricingType } : {}),
          ...(f.inputPriceUsd !== undefined ? { inputPriceUsd: f.inputPriceUsd ?? null } : {}),
          ...(f.outputPriceUsd !== undefined ? { outputPriceUsd: f.outputPriceUsd ?? null } : {}),
          ...(f.temperature !== undefined ? { temperature: f.temperature } : {}),
          ...(f.temperatureNote !== undefined ? { temperatureNote: f.temperatureNote ?? null } : {}),
          ...(f.maxTokens !== undefined ? { maxTokens: f.maxTokens } : {}),
          ...(f.maxTokensNote !== undefined ? { maxTokensNote: f.maxTokensNote ?? null } : {}),
          ...(f.contextWindow !== undefined ? { contextWindow: f.contextWindow } : {}),
          ...(f.capabilities !== undefined ? { capabilities: f.capabilities ?? null } : {}),
          ...(f.isActive !== undefined ? { isActive: f.isActive } : {}),
          ...(f.isDefault !== undefined ? { isDefault: f.isDefault } : {}),
        },
      });
    });

    await audit({
      orgId, userId: ctx.user.id,
      action: f.isDefault === true ? 'ai.model.set_default' : 'ai.model.updated',
      entityType: 'AiModel',
      entityId: model.id,
      meta: { code: updated.code, displayName: updated.displayName, isDefault: updated.isDefault, isActive: updated.isActive },
    });
    return { model: aiModelDto(updated) };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      throw new ApiError(409, 'MODEL_CODE_TAKEN', `A model with the code “${f.code}” already exists.`);
    }
    throw err;
  }
});

export const DELETE = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const model = await loadOwned(orgId, ctx.params.id);

  const promoted = await db.$transaction(async (tx) => {
    await tx.aiModel.delete({ where: { id: model.id } });
    if (!model.isDefault) return null;
    // Deleting the default must never leave the org without one: promote the
    // most recently updated remaining ACTIVE model, if any exists.
    const heir = await tx.aiModel.findFirst({
      where: { orgId, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
    if (heir) {
      await tx.aiModel.update({ where: { id: heir.id }, data: { isDefault: true } });
      return heir;
    }
    return null;
  });

  await audit({
    orgId, userId: ctx.user.id,
    action: 'ai.model.deleted',
    entityType: 'AiModel',
    entityId: model.id,
    meta: {
      code: model.code,
      displayName: model.displayName,
      wasDefault: model.isDefault,
      promotedDefaultCode: promoted?.code ?? null,
    },
  });
  return {
    id: model.id,
    promotedDefault: promoted ? { id: promoted.id, code: promoted.code, displayName: promoted.displayName } : null,
  };
});
