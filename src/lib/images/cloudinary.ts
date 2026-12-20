// Repent Enterprise — image provider: Cloudinary.
// Developed and Powered by KINGSTECH PLC.
//
// Third-party image CDN. Generous free tier (25 credits ≈ 25 GB-month across
// storage, bandwidth and transformations — approximate; check Cloudinary
// pricing for current limits), plus on-the-fly image optimization/transforms
// on the delivered URLs. Requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY
// and CLOUDINARY_API_SECRET. The upload uses Cloudinary's signed REST API —
// no vendor SDK dependency.
import { createHash } from 'crypto';
import type { ImageProvider, UploadResult } from './types';

const FOLDER = 'repent-enterprise';

export const cloudinaryImageProvider: ImageProvider = {
  key: 'CLOUDINARY',
  name: 'Cloudinary',
  requiredVars: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
  costNote:
    'Image CDN with a generous free tier (≈25 GB-month equivalent credits); paid plans beyond that (approximate — check Cloudinary pricing). Adds automatic optimization and resize transforms. Keeps image bytes OUT of your database.',
  isConfigured: () =>
    Boolean(
      process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim(),
    ),
  async upload(input, ctx): Promise<UploadResult> {
    const cloud = process.env.CLOUDINARY_CLOUD_NAME!.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY!.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET!;
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `${ctx.assetId}`;

    // Signed upload: params sorted alphabetically, k=v joined with '&', then
    // the API secret appended — sha1 hex per Cloudinary's signature spec.
    const toSign = `folder=${FOLDER}&public_id=${publicId}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(input.bytes)], { type: input.mime }), input.filename);
    form.append('api_key', apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', FOLDER);
    form.append('public_id', publicId);
    form.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, {
      method: 'POST',
      body: form,
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok || !json?.secure_url) {
      throw new Error(json?.error?.message ? String(json.error.message).slice(0, 300) : `Cloudinary upload failed (HTTP ${res.status}).`);
    }
    return { key: String(json.public_id ?? publicId), url: String(json.secure_url) };
  },
};
