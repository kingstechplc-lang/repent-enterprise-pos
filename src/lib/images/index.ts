// Repent Enterprise — image storage registry: active-provider resolution,
// honest status reporting and the upload entrypoint used by the API routes.
// Developed and Powered by KINGSTECH PLC.
//
// The ACTIVE provider is an admin choice (Settings → Image Storage, stored in
// the 'images' Setting row as { provider }). Default: DATABASE. Selecting a
// provider whose credentials are missing never fakes success — uploads fail
// with PROVIDER_NOT_CONFIGURED and the exact missing variables.
import { db } from '@/lib/db';
import { databaseImageProvider } from './database';
import { vercelBlobImageProvider } from './vercel-blob';
import { cloudinaryImageProvider } from './cloudinary';
import type { ImageProvider, ImageProviderKey, UploadInput, UploadResult } from './types';
import { IMAGE_PROVIDERS, IMAGE_UPLOAD_LIMITS } from './types';

export { IMAGE_UPLOAD_LIMITS, sanitizeFilename } from './types';
export type { ImageProviderKey, ImageProvider } from './types';

const PROVIDERS: Record<ImageProviderKey, ImageProvider> = {
  DATABASE: databaseImageProvider,
  VERCEL_BLOB: vercelBlobImageProvider,
  CLOUDINARY: cloudinaryImageProvider,
};

export function allProviders(): ImageProvider[] {
  return IMAGE_PROVIDERS.map((k) => PROVIDERS[k]);
}

export function providerByKey(key: ImageProviderKey): ImageProvider {
  return PROVIDERS[key];
}

/** Reads the admin-selected provider key from the 'images' Setting row. */
export async function getActiveProviderKey(orgId: string): Promise<ImageProviderKey> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: 'images' } } });
  if (row) {
    try {
      const v = JSON.parse(row.value);
      if (v && typeof v === 'object' && typeof (v as any).provider === 'string') {
        const key = (v as any).provider as ImageProviderKey;
        if (IMAGE_PROVIDERS.includes(key)) return key;
      }
    } catch { /* fall through to default */ }
  }
  return 'DATABASE';
}

export function providerStatus(p: ImageProvider) {
  const missingVars = p.requiredVars.filter((v) => !(process.env[v] && process.env[v]!.trim() !== ''));
  return {
    key: p.key,
    name: p.name,
    configured: missingVars.length === 0,
    requiredVars: p.requiredVars,
    missingVars,
    costNote: p.costNote,
  };
}

/**
 * Uploads bytes through the ACTIVE provider and records the ImageAsset row.
 * Returns the asset (id + url) for the caller to attach (e.g. Product.imageUrl).
 * Caller supplies a pre-generated asset id (randomUUID) so DATABASE-keyed
 * providers can name the object deterministically before any write happens.
 */
export async function storeImage(opts: {
  orgId: string;
  userId: string;
  input: UploadInput;
  assetId: string;
}): Promise<{ id: string; url: string; provider: ImageProviderKey; size: number }> {
  const activeKey = await getActiveProviderKey(opts.orgId);
  const provider = PROVIDERS[activeKey];
  if (!provider.isConfigured()) {
    const missing = provider.requiredVars.filter((v) => !(process.env[v] && process.env[v]!.trim() !== ''));
    const err = new Error(
      `The selected image provider "${provider.name}" is not configured. Missing environment variables: ${missing.join(', ')}. Set them (Vercel → Project → Settings → Environment Variables) or switch the provider in Settings → Image Storage.`,
    );
    (err as any).code = 'PROVIDER_NOT_CONFIGURED';
    (err as any).missingVars = missing;
    throw err;
  }

  let result: UploadResult;
  try {
    result = await provider.upload(opts.input, { assetId: opts.assetId, orgId: opts.orgId });
  } catch (err: any) {
    const e = new Error(`Image upload failed (${provider.name}): ${err?.message ? String(err.message).slice(0, 300) : 'unknown provider error'}`);
    (e as any).code = 'PROVIDER_UPLOAD_FAILED';
    throw e;
  }

  await db.imageAsset.create({
    data: {
      id: opts.assetId,
      orgId: opts.orgId,
      userId: opts.userId,
      provider: provider.key,
      key: result.key,
      filename: opts.input.filename,
      mime: opts.input.mime,
      size: opts.input.size,
      ...(result.data ? { data: result.data } : {}),
      url: result.url,
    },
  });

  return { id: opts.assetId, url: result.url, provider: provider.key, size: opts.input.size };
}
