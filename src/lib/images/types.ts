// Repent Enterprise — image storage provider contract.
// Developed and Powered by KINGSTECH PLC.
//
// Every provider implements the same interface so the admin can switch
// storage back-ends (Setting key 'images') without touching product flows.
// Bytes never live in the frontend longer than the upload request, and each
// upload is recorded as an ImageAsset row for usage tracking + reconciliation
// regardless of which provider holds the actual bytes.
export type ImageProviderKey = 'DATABASE' | 'VERCEL_BLOB' | 'CLOUDINARY';

export const IMAGE_PROVIDERS: ImageProviderKey[] = ['DATABASE', 'VERCEL_BLOB', 'CLOUDINARY'];

export type UploadInput = {
  bytes: Buffer;
  mime: string;
  filename: string; // sanitized, extension preserved
  size: number;
};

export type UploadResult = {
  /** provider storage key (DATABASE: asset id · Blob: pathname · Cloudinary: public_id) */
  key: string;
  /** final URL used by <img> tags (relative for the DATABASE provider) */
  url: string;
  /** base64 bytes — returned ONLY by the DATABASE provider */
  data?: string;
};

export type ImageProvider = {
  key: ImageProviderKey;
  name: string;
  /** env variables this provider requires (DATABASE requires none) */
  requiredVars: string[];
  costNote: string;
  isConfigured(): boolean;
  /**
   * Stores the bytes. `assetId` is the ImageAsset row id (pre-generated) so
   * providers that key objects by id (all of them) can name the object
   * deterministically. Throws only on a real provider failure.
   */
  upload(input: UploadInput, ctx: { assetId: string; orgId: string }): Promise<UploadResult>;
};

export const IMAGE_UPLOAD_LIMITS = {
  maxBytes: 5 * 1024 * 1024, // 5 MB hard cap for every provider
  allowedMimes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const,
};

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80);
  return cleaned || 'upload';
}
