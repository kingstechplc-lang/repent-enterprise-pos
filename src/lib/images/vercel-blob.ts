// Repent Enterprise — image provider: Vercel Blob.
// Developed and Powered by KINGSTECH PLC.
//
// Vercel's native object storage: global CDN, public URLs, and the same
// dashboard/billing as the deployment itself. Requires BLOB_READ_WRITE_TOKEN
// (Vercel Dashboard → Storage → create a Blob store linked to the project).
// Vercel plans include a free storage allowance (around 1 GB); beyond that,
// storage and data transfer are billed per GB — see Vercel pricing for the
// current numbers. Recommended provider for this deployment (Vercel + Neon).
import { put } from '@vercel/blob';
import type { ImageProvider, UploadResult } from './types';

export const vercelBlobImageProvider: ImageProvider = {
  key: 'VERCEL_BLOB',
  name: 'Vercel Blob',
  requiredVars: ['BLOB_READ_WRITE_TOKEN'],
  costNote:
    'Native Vercel storage with a global CDN. Plans include a free allowance (≈1 GB); beyond it you pay per GB stored and transferred (approximate — check Vercel Storage pricing). Keeps image bytes OUT of your database.',
  isConfigured: () => Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim()),
  async upload(input, ctx): Promise<UploadResult> {
    const result = await put(`${ctx.orgId}/${ctx.assetId}-${input.filename}`, input.bytes, {
      access: 'public',
      contentType: input.mime,
      allowOverwrite: false,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    return { key: result.pathname, url: result.url };
  },
};
