// Repent Enterprise — storefront homepage content management (Stage 7).
// Developed and Powered by KINGSTECH PLC.
//
// The owner edits the shop homepage copy from Online Shop → Homepage: hero
// title + text, an announcement strip and the featured-section title. Stored
// as the 'shop_home' Setting row (the established JSON pattern) — additive,
// org-scoped, and HONEST BY FALLBACK: every field is optional and an empty
// field means the storefront keeps its built-in default copy. No mock
// banners, no placeholder stock photos — only what the owner actually wrote.
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';

export const SHOP_HOME_SETTING_KEY = 'shop_home';

export interface ShopHomeContent {
  /** Hero headline over the storefront's first screen (null → default copy). */
  heroTitle: string | null;
  /** Hero supporting paragraph (null → default copy). */
  heroText: string | null;
  /** A short strip shown under the header (null → no strip rendered). */
  announcement: string | null;
  /** The "Featured" section heading (null → "Featured"). */
  featuredTitle: string | null;
}

export const DEFAULT_HOME_CONTENT: ShopHomeContent = {
  heroTitle: null,
  heroText: null,
  announcement: null,
  featuredTitle: null,
};

const LIMITS = {
  heroTitle: 120,
  heroText: 400,
  announcement: 160,
  featuredTitle: 80,
} as const;

function cleanField(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/\s+/g, ' ');
  if (v === '') return null;
  return v.slice(0, max);
}

/** Reads + sanitizes the 'shop_home' Setting row into typed content. */
export async function getShopHomeContent(orgId: string): Promise<ShopHomeContent> {
  const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SHOP_HOME_SETTING_KEY } } });
  if (!row) return { ...DEFAULT_HOME_CONTENT };
  try {
    const v = JSON.parse(row.value);
    if (!v || typeof v !== 'object') return { ...DEFAULT_HOME_CONTENT };
    return {
      heroTitle: cleanField(v.heroTitle, LIMITS.heroTitle),
      heroText: cleanField(v.heroText, LIMITS.heroText),
      announcement: cleanField(v.announcement, LIMITS.announcement),
      featuredTitle: cleanField(v.featuredTitle, LIMITS.featuredTitle),
    };
  } catch {
    return { ...DEFAULT_HOME_CONTENT };
  }
}

/** Validates + sanitizes admin input for the homepage editor. */
export function sanitizeHomeContentInput(input: unknown): ShopHomeContent {
  if (!input || typeof input !== 'object') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide the homepage fields to save.');
  }
  const v = input as Record<string, unknown>;
  return {
    heroTitle: cleanField(v.heroTitle, LIMITS.heroTitle),
    heroText: cleanField(v.heroText, LIMITS.heroText),
    announcement: cleanField(v.announcement, LIMITS.announcement),
    featuredTitle: cleanField(v.featuredTitle, LIMITS.featuredTitle),
  };
}

/** Upserts the 'shop_home' Setting row (admin, audit-logged at the route). */
export async function saveShopHomeContent(orgId: string, content: ShopHomeContent): Promise<ShopHomeContent> {
  await db.setting.upsert({
    where: { orgId_key: { orgId, key: SHOP_HOME_SETTING_KEY } },
    update: { value: JSON.stringify(content) },
    create: { orgId, key: SHOP_HOME_SETTING_KEY, value: JSON.stringify(content) },
  });
  return content;
}
