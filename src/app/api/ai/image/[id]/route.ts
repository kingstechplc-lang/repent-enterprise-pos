// Repent Enterprise — AI image binary endpoint: serves a generated image as
// PNG bytes (cacheable, org-scoped) and supports gallery deletion.
// Developed and Powered by KINGSTECH PLC.
import { NextResponse } from 'next/server';
import { route, ApiError, audit } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ permission: 'ai.use' }, async (ctx) => {
  const image = await db.aiImage.findUnique({ where: { id: ctx.params.id } });
  if (!image || image.orgId !== ctx.user.orgId!) {
    throw new ApiError(404, 'NOT_FOUND', 'Image not found.');
  }
  const bytes = Buffer.from(image.image, 'base64');
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Content-Length': String(bytes.length),
      'Content-Disposition': `inline; filename="repent-ai-${image.id}.png"`,
      'Cache-Control': 'private, max-age=86400',
    },
  });
});

export const DELETE = route({ permission: 'ai.use' }, async (ctx) => {
  const image = await db.aiImage.findUnique({ where: { id: ctx.params.id } });
  if (!image || image.orgId !== ctx.user.orgId!) {
    throw new ApiError(404, 'NOT_FOUND', 'Image not found.');
  }
  await db.aiImage.delete({ where: { id: image.id } });
  await audit({
    orgId: ctx.user.orgId, userId: ctx.user.id,
    action: 'ai.image.deleted',
    entityType: 'AiImage',
    entityId: image.id,
  });
  return { id: image.id };
});
