// Repent Enterprise — admin WEBSITE ASSETS API (Task 85).
// Developed and Powered by KINGTECH PLC.
//
// The owner's image desk for the public marketing site. Slots are a closed
// vocabulary (home hero, social share card, one card per published category)
// so a stray key can never shadow arbitrary page furniture.
//   GET    (content.view)   — current overrides + the categories that expose
//                             a site card, for the Assets tab's picker.
//   POST   (content.manage) — multipart upload (key, file, alt) through the
//     SAME provider pipeline as product photos (storeImage → ImageAsset →
//     Settings → Image Storage). Honest failures: PROVIDER_NOT_CONFIGURED
//     names the missing environment variables; FILE_TOO_LARGE / MIME
//     mirror the product-image limits. Audit: site.asset.uploaded.
//   PUT    (content.manage) — alt-text-only edit on an occupied slot.
//     Audit: site.asset.alt_updated.
//   DELETE (content.manage) — reset a slot to its designed default imagery.
//     Audit: site.asset.reset.
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { route, validate, ApiError, audit } from '@/lib/api';
import { storeImage, IMAGE_UPLOAD_LIMITS } from '@/lib/images';
import {
  listSiteAssets, saveSiteAsset, updateSiteAssetAlt, deleteSiteAsset, SITE_ASSET_LIMITS,
} from '@/lib/site/assets';
import { SITE_IMAGE_SLOTS } from '@/lib/site/imagery';

export const GET = route({ permission: 'content.view' }, async (ctx) => {
  const data = await listSiteAssets(ctx.user.orgId!);
  return {
    items: data.items,
    categories: data.categories,
    slots: SITE_IMAGE_SLOTS,
    limits: { maxBytes: IMAGE_UPLOAD_LIMITS.maxBytes, allowedMimes: IMAGE_UPLOAD_LIMITS.allowedMimes, altMax: SITE_ASSET_LIMITS.alt },
  };
});

const altSchema = z.object({
  key: z.string().trim().min(3).max(120),
  alt: z.string().max(SITE_ASSET_LIMITS.alt),
});

export const PUT = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const { key, alt } = validate(altSchema, ctx.body);
  const row = await updateSiteAssetAlt(orgId, key, alt);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.asset.alt_updated',
    entityType: 'SiteAsset',
    entityId: key,
    meta: { key, altLength: alt.trim().length },
  });
  return row;
});

export const POST = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  const form = await ctx.req.formData().catch(() => null);
  if (!form) throw new ApiError(400, 'NOT_MULTIPART', 'Expected a multipart/form-data upload with "key" and "file" fields.');
  const key = form.get('key');
  const file = form.get('file');
  const altField = form.get('alt');
  if (typeof key !== 'string' || key.trim() === '') throw new ApiError(400, 'NO_KEY', 'Say which site slot this image is for (the "key" field).');
  if (!(file instanceof File)) throw new ApiError(400, 'NO_FILE', 'No image file was supplied.');
  const alt = typeof altField === 'string' ? altField : '';

  if (file.size > IMAGE_UPLOAD_LIMITS.maxBytes) {
    throw new ApiError(400, 'FILE_TOO_LARGE', `Images must be at most ${Math.round(IMAGE_UPLOAD_LIMITS.maxBytes / (1024 * 1024))} MB. Compress the image and try again.`);
  }
  const mime = file.type || 'application/octet-stream';
  if (!(IMAGE_UPLOAD_LIMITS.allowedMimes as readonly string[]).includes(mime)) {
    throw new ApiError(400, 'MIME_NOT_ALLOWED', `Only ${IMAGE_UPLOAD_LIMITS.allowedMimes.join(', ')} images are accepted (received "${mime || 'unknown'}").`);
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  let stored;
  try {
    stored = await storeImage({
      orgId,
      userId: ctx.user.id,
      assetId: randomUUID(),
      input: { bytes, mime, filename: file.name || 'site-asset', size: bytes.byteLength },
    });
  } catch (err: any) {
    if (err?.code === 'PROVIDER_NOT_CONFIGURED') {
      throw new ApiError(503, 'PROVIDER_NOT_CONFIGURED', err.message, { missingVars: err.missingVars });
    }
    throw new ApiError(502, 'PROVIDER_UPLOAD_FAILED', err?.message ?? 'The image provider rejected the upload.');
  }

  const row = await saveSiteAsset(orgId, key.trim(), {
    url: stored.url,
    assetId: stored.id,
    alt,
    updatedBy: ctx.user.id,
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.asset.uploaded',
    entityType: 'SiteAsset',
    entityId: key,
    meta: { key, provider: stored.provider, size: bytes.byteLength, mime, url: stored.url.slice(0, 300) },
  });

  return { ...row, provider: stored.provider };
});

export const DELETE = route({ permission: 'content.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const key = ctx.searchParams.get('key')?.trim();
  if (!key) throw new ApiError(400, 'NO_KEY', 'Say which site slot to reset (the "key" query parameter).');
  await deleteSiteAsset(orgId, key);
  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'site.asset.reset',
    entityType: 'SiteAsset',
    entityId: key,
    meta: { key },
  });
  return { ok: true, key };
});
