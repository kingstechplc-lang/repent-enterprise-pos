# Image Storage — Providers & Costs

Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.

## 1. What was delivered (Stage 1)

A pluggable image-storage architecture with an admin-selectable provider (**Settings → Image Storage**), wired end-to-end for **product images**:

- Product form: **Upload image** button (stored through the active provider) **or** paste an image URL; live preview before saving.
- Product images show as thumbnails in the Products list and on POS catalog tiles.
- Every upload is recorded as an `ImageAsset` ledger row (provider, key, mime, size, URL) for usage tracking and reconciliation — regardless of which provider holds the bytes.
- Uploads: **max 5 MB**, JPEG / PNG / WebP / GIF only, audited (`image.uploaded`).

## 2. Providers (admin choice, Settings → Image Storage)

| Provider | Setup required | Where bytes live | Storage cost (approximate — always check the provider's current pricing) |
|---|---|---|---|
| **Database (built-in)** — default | None | PostgreSQL (`ImageAsset.data`, base64), served by `/api/images/{id}` | No extra service; counts against your **Neon PostgreSQL** capacity (free plans start at ~0.5 GB). Best for small catalogs; compress images before uploading. |
| **Vercel Blob** — recommended for this deployment | `BLOB_READ_WRITE_TOKEN` (Vercel Dashboard → Storage → Blob store linked to this project) | Vercel Blob (global CDN) | Vercel plans include a free allowance (~1 GB); beyond that, billed per GB stored and transferred. Keeps image bytes **out of the database**. |
| **Cloudinary** | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary CDN | Generous free tier (~25 credits ≈ 25 GB-month across storage/bandwidth/transforms); paid plans beyond. Adds on-the-fly image optimization. |

**Recommendation for this deployment (Vercel + Neon):** start with the built-in Database provider (zero setup), and switch to Vercel Blob as the catalog grows — it keeps Postgres lean and CDN-serves images. The provider switch is a single Select + Save; existing images keep working (each product simply stores its URL).

## 3. Switching providers

1. Settings → Image Storage → Active provider → pick a **CONFIGURED** provider → Save.
2. **New uploads** go to the new provider. Existing images are untouched — Database-stored images keep serving from `/api/images/{id}`, external ones keep pointing at their CDN URL.
3. Switching to an unconfigured provider is impossible from the UI (the option is disabled); API attempts to use an unconfigured provider fail honestly with `PROVIDER_NOT_CONFIGURED` + the missing variables — never a fake URL.

## 4. Architecture notes (for future integrations)

- Provider contract (`src/lib/images/types.ts`): every provider implements `{ key, name, requiredVars, costNote, isConfigured(), upload(bytes, ctx) }`. Adding a new provider (e.g. AWS S3, Cloudflare R2) means implementing this interface and registering it in `src/lib/images/index.ts` — no product-flow changes.
- Bytes are uploaded straight through the server route (`POST /api/images/upload`, multipart) — images never pass through any other surface, and the DATABASE provider's bytes never leave your PostgreSQL.
- `GET /api/images/{id}` is public-by-design (unguessable UUID ids, immutable cache headers, product imagery only) so `<img>`/PWA caches work everywhere; external providers 302-redirect to their CDN URL.
- The AI module's generated-image gallery (`AiImage`) is unchanged in Stage 1; routing it through this storage layer is future work.

## 5. Cost-control guidance for the business

- Compress product photos before uploading (target ≤ 300 KB each). The 5 MB cap is a safety limit, not a target.
- The Settings card shows live usage (asset count + recorded bytes) from the ImageAsset ledger — check it monthly.
- Database provider: ~0.5 GB Neon free tier ≈ 1,200+ compressed product photos; past that, consider Vercel Blob or a Neon plan upgrade.
- Vercel Blob / Cloudinary: monitor usage on the provider dashboard; both alert before paid thresholds.

## 6. Environment variables

```
BLOB_READ_WRITE_TOKEN=            # Vercel Blob (Vercel Dashboard → Storage)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Set them in **Vercel → Project → Settings → Environment Variables** and redeploy. Integrations-style honesty applies: with no credentials, the providers show `NOT_CONFIGURED` and the Database provider keeps everything working.

## 7. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Upload fails: `PROVIDER_NOT_CONFIGURED` | The active provider's env vars are missing — the error lists them exactly. Switch back to Database or set the variables. |
| Upload fails: `FILE_TOO_LARGE` | Over 5 MB — compress the image. |
| Upload fails: `MIME_NOT_ALLOWED` | Only JPEG/PNG/WebP/GIF are accepted. |
| Image not showing on POS tile | The product's `imageUrl` is empty or the URL unreachable — re-open the product form and check the preview. |
| Database-stored image 404s | The `ImageAsset` row was removed; re-upload the image. |

---

*Repent Enterprise — POS & Retail Management System. Developed and Powered by KINGSTECH PLC.*
