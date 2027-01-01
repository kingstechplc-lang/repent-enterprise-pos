// Repent Enterprise — admin-managed website imagery service (Task 85).
// Developed and Powered by KINGTECH PLC.
//
// Owns every rule for the public site's REPLACEABLE imagery so the admin API
// routes and the public server components share one spelling (the Task 83
// content.ts contract):
//   - Slots are a closed vocabulary: the home hero, the social share card
//     and one card per published shop category (key 'category.<id>').
//   - Uploaded images go through the SAME provider pipeline as product
//     photos (storeImage → ImageAsset row → Settings → Image Storage
//     provider); this module only pins the resulting URL to a slot.
//   - PUBLIC reads are SAFE: database failures answer an empty override map
//     so the marketing site keeps its designed default imagery (the Task 79
//     "always beautiful, never errors" contract). Admin paths throw
//     honestly through the API envelope.
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { listPublicCategories } from '@/lib/ecommerce/catalog';
import {
  CATEGORY_KEY_PREFIX,
  HERO_IMAGE_KEY,
  OG_IMAGE_KEY,
} from './imagery';

export const SITE_ASSET_LIMITS = {
  alt: 300,
} as const;

export type SiteAssetRow = {
  key: string;
  url: string;
  alt: string;
  updatedBy: string | null;
  updatedAt: string;
};

/** A resolved slot for the public renderer: override (if any) + designed default. */
export type ResolvedSiteAsset = {
  src: string;
  alt: string;
  overridden: boolean;
};

function toRow(a: {
  key: string; url: string; alt: string; updatedBy: string | null; updatedAt: Date;
}): SiteAssetRow {
  return {
    key: a.key,
    url: a.url,
    alt: a.alt,
    updatedBy: a.updatedBy,
    updatedAt: a.updatedAt.toISOString(),
  };
}

/** Throws an honest ApiError when the key is not a valid slot for this org. */
export async function assertSiteAssetKey(orgId: string, key: string): Promise<void> {
  if (key === HERO_IMAGE_KEY || key === OG_IMAGE_KEY) return;
  if (!key.startsWith(CATEGORY_KEY_PREFIX)) {
    throw new ApiError(400, 'INVALID_ASSET_KEY', `Asset keys are "${HERO_IMAGE_KEY}", "${OG_IMAGE_KEY}" or "category.<category id>".`);
  }
  const categoryId = key.slice(CATEGORY_KEY_PREFIX.length);
  const category = await db.category.findFirst({
    where: { id: categoryId, orgId, isActive: true },
    select: { id: true, name: true },
  });
  if (!category) {
    throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'That category does not exist in this organisation (only active categories can manage a site card).');
  }
}

/** Admin listing: every override plus the published categories it can pin. */
export async function listSiteAssets(orgId: string): Promise<{
  items: SiteAssetRow[];
  categories: { id: string; name: string; slug: string | null }[];
}> {
  const [rows, categories] = await Promise.all([
    db.siteAsset.findMany({ where: { orgId }, orderBy: { key: 'asc' } }),
    listPublicCategories(orgId),
  ]);
  return {
    items: rows.map(toRow),
    categories: categories.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
  };
}

/**
 * Upserts a slot after the bytes were stored through the image pipeline.
 * `assetId` must belong to the same org (the upload route guarantees it, but
 * this re-checks so no cross-org image can ever be pinned).
 */
export async function saveSiteAsset(
  orgId: string,
  key: string,
  input: { url: string; assetId: string; alt: string; updatedBy: string },
): Promise<SiteAssetRow> {
  await assertSiteAssetKey(orgId, key);
  if (typeof input.url !== 'string' || input.url.trim() === '' || input.url.length > 2000) {
    throw new ApiError(400, 'INVALID_URL', 'The uploaded image did not return a usable URL.');
  }
  const asset = await db.imageAsset.findFirst({ where: { id: input.assetId, orgId }, select: { id: true } });
  if (!asset) throw new ApiError(404, 'ASSET_NOT_FOUND', 'The uploaded image could not be found for this organisation.');
  const alt = (input.alt ?? '').trim().slice(0, SITE_ASSET_LIMITS.alt);
  const row = await db.siteAsset.upsert({
    where: { orgId_key: { orgId, key } },
    update: { url: input.url, assetId: input.assetId, alt, updatedBy: input.updatedBy },
    create: { orgId, key, url: input.url, assetId: input.assetId, alt, updatedBy: input.updatedBy },
  });
  return toRow(row);
}

/** Alt-text-only edit — requires an image to already occupy the slot. */
export async function updateSiteAssetAlt(orgId: string, key: string, rawAlt: unknown): Promise<SiteAssetRow> {
  await assertSiteAssetKey(orgId, key);
  if (typeof rawAlt !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', 'Provide the alt text to save.');
  const alt = rawAlt.trim().slice(0, SITE_ASSET_LIMITS.alt);
  const existing = await db.siteAsset.findUnique({ where: { orgId_key: { orgId, key } } });
  if (!existing) {
    throw new ApiError(404, 'NO_IMAGE', 'Upload an image for this slot first — the designed default carries its own alt text.');
  }
  const row = await db.siteAsset.update({ where: { id: existing.id }, data: { alt } });
  return toRow(row);
}

/** Reset a slot to its designed default (delete the override row). */
export async function deleteSiteAsset(orgId: string, key: string): Promise<void> {
  await assertSiteAssetKey(orgId, key);
  const existing = await db.siteAsset.findUnique({ where: { orgId_key: { orgId, key } } });
  if (existing) await db.siteAsset.delete({ where: { id: existing.id } });
}

/**
 * PUBLIC SAFE read — every failure (unreachable database, dead table) answers
 * an empty map, and the caller falls back to the designed default imagery.
 */
export async function resolveSiteAssetsSafe(orgId: string): Promise<Map<string, { url: string; alt: string }>> {
  const out = new Map<string, { url: string; alt: string }>();
  try {
    const rows = await db.siteAsset.findMany({ where: { orgId }, select: { key: true, url: true, alt: true } });
    for (const r of rows) out.set(r.key, { url: r.url, alt: r.alt });
  } catch {
    return out;
  }
  return out;
}
