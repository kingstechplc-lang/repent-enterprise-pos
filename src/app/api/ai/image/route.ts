// Repent Enterprise — AI Creative Studio: text-to-image generation (server-side
// z-ai-web-dev-sdk) with a shared org gallery (latest 40 kept, metadata-only
// listing; the binary is served by /api/ai/image/[id]).
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';
import { aiGenerateImage, aiProviderConfigured } from '@/lib/zai';

// Sizes the generation API accepts: 512–2880px, multiples of 32 (the 720px
// sizes from the SDK docs fail with 400 — 720 is not a multiple of 32).
const SUPPORTED_SIZES = ['1024x1024', '768x1344', '864x1152', '1344x768', '1152x864'] as const;
type AiImageSize = (typeof SUPPORTED_SIZES)[number];
const GALLERY_KEEP = 40;

const generateSchema = z.object({
  prompt: z.string().trim().min(3, 'Describe the image you want (at least 3 characters).').max(2000, 'Prompt is too long (max 2000 characters).'),
  size: z.enum(SUPPORTED_SIZES).default('1024x1024'),
});

export const GET = route({ permission: 'ai.use' }, async (ctx) => {
  const items = await db.aiImage.findMany({
    where: { orgId: ctx.user.orgId! },
    orderBy: { createdAt: 'desc' },
    take: 24,
    select: { id: true, prompt: true, size: true, createdAt: true },
  });
  return { items };
});

export const POST = route({ permission: 'ai.use' }, async (ctx) => {
  const { prompt, size } = validate(generateSchema, ctx.body) as { prompt: string; size: AiImageSize };
  const orgId = ctx.user.orgId!;
  const userId = ctx.user.id;

  if (!aiProviderConfigured()) {
    throw new ApiError(503, 'AI_NOT_CONFIGURED', 'No AI provider is configured. Set OPENAI_API_KEY (any OpenAI-compatible provider) to enable image generation on this host.');
  }

  let base64: string | undefined;
  try {
    base64 = await aiGenerateImage(prompt, size);
  } catch (err) {
    console.error('[ai/image] generation failed:', (err as Error)?.message ?? err);
    throw new ApiError(502, 'AI_UNAVAILABLE', 'Image generation is not responding right now. Please try again.');
  }
  if (!base64) throw new ApiError(502, 'AI_EMPTY', 'The image service returned an empty result. Please try again.');

  const image = await db.aiImage.create({ data: { orgId, userId, prompt, size, image: base64 } });

  // Keep only the newest GALLERY_KEEP images per org (oldest pruned).
  const excess = await db.aiImage.findMany({
    where: { orgId },
    orderBy: { createdAt: 'desc' },
    skip: GALLERY_KEEP,
    select: { id: true },
  });
  if (excess.length > 0) {
    await db.aiImage.deleteMany({ where: { id: { in: excess.map((e) => e.id) } } });
  }

  await audit({
    orgId, userId,
    action: 'ai.image.generated',
    entityType: 'AiImage',
    entityId: image.id,
    meta: { size },
  });

  return { id: image.id, prompt, size, createdAt: image.createdAt };
});
