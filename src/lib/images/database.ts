// Repent Enterprise — image provider: DATABASE (default).
// Developed and Powered by KINGSTECH PLC.
//
// Stores the image bytes base64-encoded inside the ImageAsset row and serves
// them through /api/images/{id}. Zero setup, zero external accounts, zero
// extra cost beyond the Neon PostgreSQL storage the org already pays for —
// the honest always-works default. Cost grows with the catalog, so heavy
// catalogs should move to a storage provider (see docs/IMAGE-STORAGE.md).
import type { ImageProvider, UploadInput, UploadResult } from './types';

export const databaseImageProvider: ImageProvider = {
  key: 'DATABASE',
  name: 'Database (built-in)',
  requiredVars: [],
  costNote:
    'No extra service or account — images live inside your PostgreSQL database and count against its storage capacity (Neon free plans start at 0.5 GB). Best for small catalogs; switch to a storage provider as usage grows.',
  isConfigured: () => true,
  async upload(input: UploadInput, ctx: { assetId: string; orgId: string }): Promise<UploadResult> {
    return {
      key: ctx.assetId,
      url: `/api/images/${ctx.assetId}`,
      data: input.bytes.toString('base64'),
    };
  },
};
