// Repent Enterprise — image upload endpoint: accepts multipart/form-data
// (field "file"), stores it through the ACTIVE image provider and records an
// ImageAsset row. Developed and Powered by KINGTECH PLC.
//
// Limits: 5 MB, JPEG/PNG/WebP/GIF only (IMAGE_UPLOAD_LIMITS). Honesty: when
// the selected provider's credentials are missing the upload fails with
// PROVIDER_NOT_CONFIGURED + the exact missing variables — never a fake URL.
import { randomUUID } from 'crypto';
import { route, ApiError, audit } from '@/lib/api';
import { storeImage, IMAGE_UPLOAD_LIMITS, sanitizeFilename } from '@/lib/images';

export const POST = route({ permission: 'products.update' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  const form = await ctx.req.formData().catch(() => null);
  if (!form) throw new ApiError(400, 'NOT_MULTIPART', 'Expected a multipart/form-data upload with a "file" field.');
  const file = form.get('file');
  if (!(file instanceof File)) throw new ApiError(400, 'NO_FILE', 'No file was supplied in the "file" field.');

  const purpose = form.get('purpose') === 'product' ? 'product' : 'product'; // single purpose today; forward-compat

  if (file.size > IMAGE_UPLOAD_LIMITS.maxBytes) {
    throw new ApiError(400, 'FILE_TOO_LARGE', `Images must be at most ${Math.round(IMAGE_UPLOAD_LIMITS.maxBytes / (1024 * 1024))} MB. Compress the image and try again.`);
  }
  const mime = file.type || 'application/octet-stream';
  if (!(IMAGE_UPLOAD_LIMITS.allowedMimes as readonly string[]).includes(mime)) {
    throw new ApiError(400, 'MIME_NOT_ALLOWED', `Only ${IMAGE_UPLOAD_LIMITS.allowedMimes.join(', ')} images are accepted (received "${mime || 'unknown'}").`);
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const size = bytes.byteLength;

  let stored;
  try {
    stored = await storeImage({
      orgId,
      userId: ctx.user.id,
      assetId: randomUUID(),
      input: { bytes, mime, filename: sanitizeFilename(file.name || 'upload'), size },
    });
  } catch (err: any) {
    if (err?.code === 'PROVIDER_NOT_CONFIGURED') {
      throw new ApiError(503, 'PROVIDER_NOT_CONFIGURED', err.message, { missingVars: err.missingVars });
    }
    throw new ApiError(502, 'PROVIDER_UPLOAD_FAILED', err?.message ?? 'The image provider rejected the upload.');
  }

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'image.uploaded',
    entityType: 'ImageAsset',
    entityId: stored.id,
    meta: { purpose, provider: stored.provider, size, mime, url: stored.url.slice(0, 300) },
  });

  return { id: stored.id, url: stored.url, provider: stored.provider, size, mime };
});
