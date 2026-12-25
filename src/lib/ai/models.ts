// Repent Enterprise — AI model registry (server-side only).
// The admin-managed catalog of chat models behind the assistant: which model
// codes exist, what they cost, how they behave and which one answers when no
// explicit choice is made. Metadata mirrors the owner's model-spec sheet
// exactly (Task 75):
//   MODEL CODE · DISPLAY NAME · DESCRIPTION · PRICING TYPE · TEMPERATURE ·
//   MAX TOKEN · CONTEXT WINDOW · CAPABILITIES
// Developed and Powered by KINGTECH PLC.
import type { AiModel } from '@prisma/client';
import { db } from '@/lib/db';
import { aiProviderConfigured } from '@/lib/zai';

/** The owner's requested starter catalog, seeded once per org (Task 75 spec):
 *  the fast open-weight GPT-OSS 20B in its paid and free (rate-limited)
 *  OpenRouter variants. The admin can add, edit, deactivate or delete these
 *  like any other model — the seed only guarantees the catalog is never empty. */
export const SEED_MODELS: {
  code: string;
  displayName: string;
  description: string;
  pricingType: string;
  inputPriceUsd: number | null;
  outputPriceUsd: number | null;
  temperature: number;
  temperatureNote: string;
  maxTokens: number;
  maxTokensNote: string;
  contextWindow: number;
  capabilities: string;
  isActive: boolean;
  isDefault: boolean;
}[] = [
  {
    code: 'openai/gpt-oss-20b',
    displayName: 'GPT-OSS 20B',
    description:
      'Fast, compact open-weight MoE model (~20B params, ~3.6B active). Good for notes, summaries, coding assist, and general business chat with low latency.',
    pricingType: 'Paid',
    inputPriceUsd: 0.075,
    outputPriceUsd: 0.3,
    temperature: 0.7,
    temperatureNote: '0.2 (clinical/docs) · 0.7 (general chat)',
    maxTokens: 2048,
    maxTokensNote: '65536 (API max completion) · suggested default: 1024–2048',
    contextWindow: 131072,
    capabilities:
      'Text in/out,Reasoning,Tool/function calling,Structured JSON,Long context,Multilingual,Fast (~1000 t/s)',
    isActive: true,
    isDefault: true,
  },
  {
    code: 'openai/gpt-oss-20b:free',
    displayName: 'GPT-OSS 20B (Free)',
    description:
      'The same fast, compact open-weight MoE model on OpenRouter\u2019s free tier — rate-limited per day but costs nothing. Great for trying the assistant before spending credits.',
    pricingType: 'Free (rate-limited)',
    inputPriceUsd: null,
    outputPriceUsd: null,
    temperature: 0.7,
    temperatureNote: '0.2 (clinical/docs) · 0.7 (general chat)',
    maxTokens: 2048,
    maxTokensNote: '65536 (API max completion) · suggested default: 1024–2048',
    contextWindow: 131072,
    capabilities: 'Text in/out,Reasoning,Structured JSON,Long context,Multilingual',
    isActive: true,
    isDefault: false,
  },
];

/** Creates the starter catalog the first time an org opens the registry.
 *  Idempotent + race-safe: the (orgId, code) unique index + skipDuplicates
 *  make concurrent first calls harmless no-ops. */
export async function ensureAiModelsSeeded(orgId: string): Promise<void> {
  try {
    const count = await db.aiModel.count({ where: { orgId } });
    if (count > 0) return;
    await db.aiModel.createMany({
      data: SEED_MODELS.map((m) => ({ ...m, orgId })),
      skipDuplicates: true,
    });
  } catch (err) {
    // A seed failure must never take the assistant down — the org simply
    // starts with an empty registry and the admin adds models manually.
    console.error('[ai/models] seed failed:', (err as Error)?.message ?? err);
  }
}

/** Ordered for the management UI: the default first, then active models by
 *  recency, then the switched-off ones. */
export async function listAiModels(orgId: string): Promise<AiModel[]> {
  await ensureAiModelsSeeded(orgId);
  return db.aiModel.findMany({
    where: { orgId },
    orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { updatedAt: 'desc' }],
  });
}

/** Resolves the model a chat request should run on. An explicit modelId must
 *  belong to the org; callers enforce active-state policy. Without one, the
 *  org's active default answers, else any active model. Null only when the
 *  registry is genuinely empty (the caller then falls back to the provider's
 *  own default — e.g. plain OpenAI needs no model id). */
export async function getChatModel(orgId: string, modelId?: string | null): Promise<AiModel | null> {
  if (modelId) {
    const explicit = await db.aiModel.findUnique({ where: { id: modelId } });
    return explicit && explicit.orgId === orgId ? explicit : null;
  }
  await ensureAiModelsSeeded(orgId);
  const def = await db.aiModel.findFirst({ where: { orgId, isDefault: true, isActive: true } });
  if (def) return def;
  return db.aiModel.findFirst({ where: { orgId, isActive: true }, orderBy: { updatedAt: 'desc' } });
}

/** What the assistant UI should show about the configured provider. */
export function chatProviderInfo(): { configured: boolean; kind: string; baseUrl: string } {
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const usingKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  return {
    configured: aiProviderConfigured(),
    kind: usingKey ? 'OpenAI-compatible endpoint' : 'Z.ai built-in service',
    baseUrl: usingKey ? baseUrl : 'z-ai (built-in)',
  };
}

/** JSON-safe projection for API responses (dates become ISO strings). */
export function aiModelDto(m: AiModel) {
  return {
    id: m.id,
    code: m.code,
    displayName: m.displayName,
    description: m.description,
    pricingType: m.pricingType,
    inputPriceUsd: m.inputPriceUsd,
    outputPriceUsd: m.outputPriceUsd,
    temperature: m.temperature,
    temperatureNote: m.temperatureNote,
    maxTokens: m.maxTokens,
    maxTokensNote: m.maxTokensNote,
    contextWindow: m.contextWindow,
    capabilities: m.capabilities,
    isActive: m.isActive,
    isDefault: m.isDefault,
    lastUsedAt: m.lastUsedAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}
