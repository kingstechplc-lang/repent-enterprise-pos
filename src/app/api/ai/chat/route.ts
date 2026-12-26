// Repent Enterprise — AI assistant chat endpoint. Persists the conversation,
// grounds every reply in a LIVE business snapshot (sales, inventory, customers)
// so nothing is presented to users that wasn't computed from real data.
// z-ai-web-dev-sdk runs SERVER-SIDE only.
// Task 75: the admin's model registry decides WHICH model answers — an
// explicit per-message choice, else the org's default.
// Developed and Powered by KINGTECH PLC.
import { z } from 'zod';
import type { AiModel } from '@prisma/client';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { buildBusinessContext, toSdkMessages, AI_SYSTEM_PROMPT_INTRO } from '@/lib/ai-context';
import { aiChatComplete, aiProviderConfigured } from '@/lib/zai';
import { getChatModel } from '@/lib/ai/models';

const bodySchema = z.object({
  conversationId: z.string().min(1).max(64).nullish(),
  message: z.string().trim().min(1, 'Message cannot be empty.').max(4000, 'Message is too long (max 4000 characters).'),
  // Task 75: which registry model answers — omitted = the org's default.
  modelId: z.string().min(1).max(64).nullish(),
});

/** Rejects if the promise doesn't settle in ms — protects users from a hung model call. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('AI_TIMEOUT')), ms)),
  ]);
}

export const POST = route({ permission: 'ai.use' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  // Provider check FIRST: without it every attempt on an unconfigured host would
  // create a new empty conversation + persist the user's message before failing —
  // junk data accumulating on every retry. Fail fast, create nothing.
  if (!aiProviderConfigured()) {
    throw new ApiError(503, 'AI_NOT_CONFIGURED', 'No AI provider is configured. Set OPENAI_API_KEY (any OpenAI-compatible provider) to enable the assistant on this host.');
  }

  // Task 75 — resolve WHICH registry model answers, still before creating or
  // persisting anything (the same fail-fast rule as the provider check):
  //   - an explicit modelId must exist, belong to this org and be switched on;
  //   - no choice = the org's active default (seeded on first use);
  //   - an empty registry falls back to the provider's own default model.
  const { conversationId, message, modelId } = validate(bodySchema, ctx.body);
  let chatModel: AiModel | null = null;
  if (modelId) {
    chatModel = await getChatModel(orgId, modelId);
    if (!chatModel) {
      throw new ApiError(404, 'MODEL_NOT_FOUND', 'That model does not exist in your registry.');
    }
    if (!chatModel.isActive) {
      throw new ApiError(400, 'MODEL_INACTIVE', `“${chatModel.displayName}” is switched off. Enable it in AI → Models or pick another model.`);
    }
  } else {
    chatModel = await getChatModel(orgId);
  }

  // Resolve or create the conversation (strictly owned by this user, this org).
  let conversation;
  if (conversationId) {
    conversation = await db.aiConversation.findUnique({ where: { id: conversationId } });
    if (!conversation || conversation.orgId !== orgId || conversation.userId !== userId) {
      throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
    }
  } else {
    const title = message.length > 60 ? `${message.slice(0, 59)}…` : message;
    conversation = await db.aiConversation.create({ data: { orgId, userId, title } });
  }

  // Persist the user's message, then load history (includes it) + live context.
  await db.aiMessage.create({ data: { conversationId: conversation.id, role: 'user', content: message } });
  const [history, snapshot, org] = await Promise.all([
    db.aiMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'asc' } }),
    buildBusinessContext(orgId, ctx.user.branchId ?? null),
    db.organization.findUnique({ where: { id: orgId }, select: { name: true, currencySymbol: true } }),
  ]);

  const ccy = org?.currencySymbol ?? 'GH₵';
  const systemPrompt = `${AI_SYSTEM_PROMPT_INTRO(org?.name ?? 'Repent Enterprise', ccy)}

${snapshot}

RULES:
- Ground every relevant answer in the snapshot above; quote its real figures.
- Never invent numbers. If the question needs data the snapshot lacks, say exactly what's missing and name the module that has it (Reports & Analytics, Inventory & Stock, Batches & Expiry, Customers, Promotions & Bundles, Accounting…).
- Money is already in ${ccy} (cedis). Keep it that way.
- Be concise and skimmable: short paragraphs, tight bullet lists, bold the key figures. Use markdown.
- Format for a chat panel: when comparing several items, products or periods, prefer a compact markdown table (right-align numeric columns) over long prose; keep tables to 4–6 columns max. Use ### small headings to separate sections of a longer answer.
- Output PURE markdown only — never HTML tags or entities (no <br>, <b>, <div>, &nbsp;…). Line breaks are a blank line between paragraphs; bullets are "- "; bold is **text**.
- You may also advise on general retail/business topics (pricing, marketing, stock strategy, Ghana market context) using your knowledge — just keep business DATA strictly from the snapshot.
- Today's date is ${new Date().toISOString().slice(0, 10)} (Africa/Accra).`;

  const messages = toSdkMessages(systemPrompt, history);

  let reply: string | undefined;
  for (let attempt = 1; attempt <= 2 && !reply; attempt++) {
    try {
      reply = await withTimeout(
        aiChatComplete(messages, {
          model: chatModel?.code,
          temperature: chatModel?.temperature,
          maxTokens: chatModel?.maxTokens,
        }),
        90_000
      );
    } catch (err) {
      console.error(`[ai/chat] attempt ${attempt} failed:`, (err as Error)?.message ?? err);
      if (attempt >= 2) {
        throw new ApiError(502, 'AI_UNAVAILABLE', 'The AI service is not responding right now. Your message was saved — please try again.');
      }
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  if (!reply) throw new ApiError(502, 'AI_EMPTY', 'The AI returned an empty response. Please try again.');

  await db.aiMessage.create({
    data: { conversationId: conversation.id, role: 'assistant', content: reply, model: chatModel?.displayName ?? null },
  });
  await db.aiConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
  if (chatModel) {
    // Best-effort usage stamp — never blocks the reply.
    db.aiModel.update({ where: { id: chatModel.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  }
  await audit({
    orgId, userId,
    action: 'ai.chat',
    entityType: 'AiConversation',
    entityId: conversation.id,
    meta: { messages: history.length + 1, model: chatModel?.code ?? null },
  });

  return {
    conversationId: conversation.id,
    title: conversation.title,
    reply,
    model: chatModel ? { id: chatModel.id, code: chatModel.code, displayName: chatModel.displayName } : null,
  };
});
