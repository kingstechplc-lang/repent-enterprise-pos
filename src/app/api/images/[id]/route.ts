// Repent Enterprise — image serving: streams bytes stored by the DATABASE
// provider and redirects to the CDN URL for external providers.
// Developed and Powered by KINGSTECH PLC.
//
// PUBLIC BY DESIGN: ids are unguessable UUIDs and the assets are product
// imagery, so the route needs no session (this also keeps <img>/next-image
// loading simple and lets the service worker cache responses). Content never
// changes for a given id — responses are immutable and cacheable.
import { route, ApiError } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ public: true }, async (ctx) => {
  const id = ctx.params.id;
  const asset = await db.imageAsset.findUnique({ where: { id } });
  if (!asset) throw new ApiError(404, 'NOT_FOUND', 'Image not found.');

  if (asset.provider !== 'DATABASE' || !asset.data) {
    // External provider (Vercel Blob / Cloudinary): redirect to the CDN URL.
    return Response.redirect(asset.url, 302);
  }

  const bytes = Buffer.from(asset.data, 'base64');
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': asset.mime,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
});
