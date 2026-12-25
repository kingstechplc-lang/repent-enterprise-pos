// Repent Enterprise — AI model registry API: the admin-managed catalog of chat
// models (Task 75). Reading needs ai.use (the assistant picker lists models);
// writing needs integrations.manage (catalog curation is a configuration task,
// same class as the Integrations hub).
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { listAiModels, chatProviderInfo, aiModelDto } from '@/lib/ai/models';

/** Shared field shape — the owner's model-spec sheet, field for field. */
const aiModelFieldsSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'Model code is too short.')
    .max(120, 'Model code is too long.')
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/, 'Model code looks invalid — e.g. openai/gpt-oss-20b'),
  displayName: z.string().trim().min(1, 'Display name is required.').max(80, 'Display name is too long (max 80 characters).'),
  description: z.string().trim().max(1000, 'Description is too long (max 1000 characters).').nullish(),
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

export const GET = route({ permission: 'ai.use' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const [items, provider] = [await listAiModels(orgId), chatProviderInfo()];
  return { items: items.map(aiModelDto), provider };
});

export const POST = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const f = validate(aiModelFieldsSchema, ctx.body);
  const wantDefault = f.isDefault === true;

  try {
    const created = await db.$transaction(async (tx) => {
      if (wantDefault) {
        await tx.aiModel.updateMany({ where: { orgId, isDefault: true }, data: { isDefault: false } });
      }
      // The first model in an empty registry becomes the default automatically —
      // an org must always have an answer ready when no explicit choice is made.
      const existingCount = await tx.aiModel.count({ where: { orgId } });
      return tx.aiModel.create({
        data: {
          orgId,
          code: f.code,
          displayName: f.displayName,
          description: f.description ?? null,
          pricingType: f.pricingType || 'Paid',
          inputPriceUsd: f.inputPriceUsd ?? null,
          outputPriceUsd: f.outputPriceUsd ?? null,
          temperature: f.temperature ?? 0.7,
          temperatureNote: f.temperatureNote ?? null,
          maxTokens: f.maxTokens ?? 2048,
          maxTokensNote: f.maxTokensNote ?? null,
          contextWindow: f.contextWindow ?? 131072,
          capabilities: f.capabilities ?? null,
          isActive: f.isActive ?? true,
          isDefault: wantDefault || existingCount === 0,
        },
      });
    });

    await audit({
      orgId, userId: ctx.user.id,
      action: 'ai.model.created',
      entityType: 'AiModel',
      entityId: created.id,
      meta: { code: created.code, displayName: created.displayName, isDefault: created.isDefault },
    });
    return { model: aiModelDto(created) };
  } catch (err: any) {
    // Prisma P2002: the (orgId, code) unique index — a duplicate model code.
    if (err?.code === 'P2002') {
      throw new ApiError(409, 'MODEL_CODE_TAKEN', `A model with the code “${f.code}” already exists.`);
    }
    throw err;
  }
});
