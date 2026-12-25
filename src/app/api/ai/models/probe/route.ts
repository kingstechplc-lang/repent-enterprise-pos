// Repent Enterprise — AI model probe endpoint (Task 75): proves a model code
// actually answers with the credentials saved in the Integrations hub — a
// one-word, 16-token completion against the live provider. This is the check
// that matters: the hub's "Test connection" proves the KEY is accepted; this
// proves KEY + MODEL CODE together. (Route folder is "probe", not "test": the
// repo's .gitignore excludes any path named "test" — the first push silently
// dropped a test/ route and production answered 405.)
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { aiChatComplete, aiProviderConfigured } from '@/lib/zai';

const bodySchema = z.object({ id: z.string().min(1) });

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('The test timed out.')), ms))]);
}

export const POST = route({ permission: 'integrations.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { id } = validate(bodySchema, ctx.body);
  const model = await db.aiModel.findUnique({ where: { id } });
  if (!model || model.orgId !== orgId) {
    throw new ApiError(404, 'NOT_FOUND', 'Model not found.');
  }
  if (!aiProviderConfigured()) {
    throw new ApiError(
      503,
      'AI_NOT_CONFIGURED',
      'No AI provider is configured. Add your API key in Settings → Integrations → AI Provider first.'
    );
  }

  const started = Date.now();
  try {
    const reply = await withTimeout(
      aiChatComplete(
        [{ role: 'user', content: 'Reply with the single word: ok' }],
        // 16 tokens is NOT enough for reasoning models (gpt-oss spends its whole
        // completion budget on internal reasoning first and returns empty
        // content) — 512 keeps the probe near-free while leaving room to think.
        { model: model.code, temperature: Math.min(model.temperature, 1), maxTokens: 512 }
      ),
      30_000
    );
    await db.aiModel.update({ where: { id: model.id }, data: { lastUsedAt: new Date() } });
    await audit({
      orgId, userId: ctx.user.id,
      action: 'ai.model.tested',
      entityType: 'AiModel',
      entityId: model.id,
      meta: { code: model.code, ok: true, latencyMs: Date.now() - started },
    });
    return {
      ok: true,
      latencyMs: Date.now() - started,
      preview: reply.slice(0, 80),
      model: { id: model.id, code: model.code, displayName: model.displayName },
    };
  } catch (err) {
    const message = String((err as Error)?.message ?? err).slice(0, 400);
    await audit({
      orgId, userId: ctx.user.id,
      action: 'ai.model.tested',
      entityType: 'AiModel',
      entityId: model.id,
      outcome: 'FAILURE',
      meta: { code: model.code, ok: false, error: message.slice(0, 200) },
    });
    return { ok: false, message, model: { id: model.id, code: model.code, displayName: model.displayName } };
  }
});
