// Repent Enterprise — public marketing-site data (Task 79; Task 85 assets).
// Developed and Powered by KINGTECH PLC.
//
// The marketing site renders LIVE org data when the database is reachable
// (production on Neon): the real business name, phone, address and the shop's
// published categories — each mapped to curated brand imagery the owner can
// REPLACE from the admin Assets tab (Task 85 SiteAsset overrides win; the
// curated pictures are the designed defaults). When the DB is NOT reachable
// (local dev without Postgres, a cold sandbox), it degrades to a
// fully-designed static default so the page is always beautiful and never
// errors: marketing content must not depend on database uptime.
//
// Task 85: the shop is a GENERAL retailer — provisions, books & stationery,
// mother & babycare, antenatal & postnatal, household goods — and the
// designed defaults now tell that whole story, not one department.
import { listPublicCategories, resolvePublicOrg, shopHost } from '@/lib/ecommerce/catalog';
import { canonicalHost, configuredHostList, hostMatchesConfigured } from '@/lib/public-hosts';
import { headers } from 'next/headers';
import {
  listRecentPosts,
  listNavPages,
  listActiveFaqsSafe,
  listActiveTestimonialsSafe,
  getSiteSettings,
  type PublicPost,
  type FaqRow,
  type TestimonialRow,
  type NavPage,
  type SiteContentSettings,
} from '@/lib/site/content';
import { resolveSiteAssetsSafe } from '@/lib/site/assets';
import {
  DEFAULT_DEPARTMENTS,
  DEFAULT_HERO_IMAGE,
  DEFAULT_HERO_ALT,
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_ALT,
  CATEGORY_KEY_PREFIX,
  HERO_IMAGE_KEY,
  OG_IMAGE_KEY,
  defaultImageForCategory,
  defaultBlurbForCategory,
} from '@/lib/site/imagery';

export type SiteCategory = {
  name: string;
  /** Link target — a live published category slug when available, else the shop home. */
  href: string;
  image: string;
  alt: string;
  blurb: string;
};

export type SiteData = {
  orgName: string;
  tagline: string;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  categories: SiteCategory[];
  /** True when the org record was actually read from the database. */
  live: boolean;
  /** The landing hero photograph — an admin override or the designed default. */
  heroImage: string;
  /** Honest alt text for the hero (admin-manageable alongside the image). */
  heroAlt: string;
  /** The social share card — an admin override or the designed default. */
  ogImage: { src: string; alt: string };
  // ---- Task 83: admin-managed content (safe reads, designed fallbacks) ----
  /** Owner's presentation overrides (announcement strip, hero copy…). */
  settings: SiteContentSettings;
  /** Active FAQs from the CMS; falls back to the designed defaults below. */
  faqs: { q: string; a: string }[];
  /** Active testimonials from the CMS; falls back to the designed defaults. */
  testimonials: { name: string; area: string; quote: string; rating: number }[];
  /** Latest published posts for the home teaser (possibly empty). */
  recentPosts: PublicPost[];
  /** Published pages the owner pinned into the public navigation. */
  navPages: NavPage[];
};

/** The designed default departments (shared with the admin Assets tab). */
const FALLBACK_CATEGORIES: SiteCategory[] = DEFAULT_DEPARTMENTS.map((d) => ({
  name: d.name,
  href: shopHref(),
  image: d.image,
  alt: `${d.name} at Repent Enterprise`,
  blurb: d.blurb,
}));

const FALLBACK: SiteData = {
  orgName: 'Repent Enterprise',
  tagline:
    'Provisions, books & stationery, babycare and everyday essentials for Ghanaian homes, schools and businesses — quality you can trust, prices you can afford.',
  phone: null,
  whatsapp: null,
  // Task 86: the business is officially based in Tepa (owner-confirmed) —
  // even the dead-database fallback tells the true story.
  address: 'Tepa, Ashanti Region, Ghana',
  categories: FALLBACK_CATEGORIES,
  live: false,
  heroImage: DEFAULT_HERO_IMAGE,
  heroAlt: DEFAULT_HERO_ALT,
  ogImage: { src: DEFAULT_OG_IMAGE, alt: DEFAULT_OG_ALT },
  // Designed defaults for the CMS-managed blocks (the pre-Task-83 copy):
  // empty tables and unreachable databases keep the site exactly as
  // beautiful and as honest as it was — only what the owner writes changes it.
  settings: {
    announcement: null,
    heroTitle: null,
    heroSubtitle: null,
    openingHours: null,
  },
  faqs: [],
  testimonials: [],
  recentPosts: [],
  navPages: [],
};

/** Maps live published categories onto the site cards, honouring overrides. */
function toSiteCategories(
  names: { id: string; name: string; slug: string | null }[],
  start: number,
  overrides: Map<string, { url: string; alt: string }>,
): SiteCategory[] {
  return names.map((c, i) => {
    const ov = overrides.get(`${CATEGORY_KEY_PREFIX}${c.id}`);
    // Same keyword family for picture AND copy — never a photograph from one
    // department with the blurb of another.
    const familyImage = defaultImageForCategory(c.name, start + i);
    const familyBlurb = defaultBlurbForCategory(c.name, start + i);
    return {
      name: c.name,
      href: c.slug ? shopHref(`/c/${c.slug}`) : shopHref(),
      image: ov?.url ?? familyImage,
      alt: ov?.alt?.trim() ? ov.alt : `${c.name} at Repent Enterprise`,
      blurb: familyBlurb,
    };
  });
}

/**
 * Loads site data; never throws. Database failures fall back to the curated
 * static content (see header note) — a marketing page must always render.
 * CMS blocks (settings, FAQs, testimonials, posts, nav pages) and image
 * overrides are safe reads that degrade the same way: the designed content
 * stays when a table is empty or the database is unreachable.
 */
export async function getSiteData(): Promise<SiteData> {
  try {
    const org = await resolvePublicOrg();
    if (!org) return FALLBACK;
    let categories = FALLBACK.categories;
    try {
      const cats = await listPublicCategories(org.id);
      if (cats.length > 0) {
        const overrides = await resolveSiteAssetsSafe(org.id);
        const first = toSiteCategories(cats, 0, overrides);
        // Live categories first; curated department cards fill any gap up to 6.
        const rest = FALLBACK.categories.slice(first.length);
        categories = [...first, ...rest].slice(0, 6);
      }
    } catch { /* categories are enrichment, never load-bearing */ }
    // Task 83 + Task 85 — every CMS block is a SAFE read (catches its own DB
    // errors, answers empty/default on failure) so this aggregate can never
    // fail the page.
    const [settings, faqRows, testimonialRows, recentPosts, navPages, assets] = await Promise.all([
      getSiteSettings(org.id),
      listActiveFaqsSafe(org.id),
      listActiveTestimonialsSafe(org.id),
      listRecentPosts(org.id, 3),
      listNavPages(org.id),
      resolveSiteAssetsSafe(org.id),
    ]);
    const heroOv = assets.get(HERO_IMAGE_KEY);
    const ogOv = assets.get(OG_IMAGE_KEY);
    return {
      ...FALLBACK,
      orgName: org.name ?? FALLBACK.orgName,
      phone: org.phone ?? null,
      whatsapp: org.phone ?? null,
      address: org.address ?? null,
      categories,
      live: true,
      heroImage: heroOv?.url ?? DEFAULT_HERO_IMAGE,
      heroAlt: heroOv?.alt?.trim() ? heroOv.alt : DEFAULT_HERO_ALT,
      ogImage: {
        src: ogOv?.url ?? DEFAULT_OG_IMAGE,
        alt: ogOv?.alt?.trim() ? ogOv.alt : DEFAULT_OG_ALT,
      },
      settings,
      faqs: faqRows.map((f: FaqRow) => ({ q: f.question, a: f.answer })),
      testimonials: testimonialRows.map((t: TestimonialRow) => ({
        name: t.name,
        area: t.area,
        quote: t.quote,
        rating: t.rating,
      })),
      recentPosts,
      navPages,
    };
  } catch {
    return FALLBACK;
  }
}

/** The social share card on its own (layout metadata) — safe, never throws. */
export async function getSiteOgImage(): Promise<{ src: string; alt: string }> {
  try {
    const org = await resolvePublicOrg();
    if (!org) return { src: DEFAULT_OG_IMAGE, alt: DEFAULT_OG_ALT };
    const assets = await resolveSiteAssetsSafe(org.id);
    const ogOv = assets.get(OG_IMAGE_KEY);
    return {
      src: ogOv?.url ?? DEFAULT_OG_IMAGE,
      alt: ogOv?.alt?.trim() ? ogOv.alt : DEFAULT_OG_ALT,
    };
  } catch {
    return { src: DEFAULT_OG_IMAGE, alt: DEFAULT_OG_ALT };
  }
}

/** '' when this request is served on the configured site host (clean URLs:
 *  /blog, /pages/x — the middleware rewrites into /site/*); '/site' anywhere
 *  else (POS host, previews). The same contract shopPrefix() holds for /shop.
 *  Task 87: matching is multi-host AND www-tolerant (a www variant of the
 *  configured host serves the same experience — see public-hosts.ts).
 *  Await headers() per request — no caching of hosts. */
export async function sitePrefix(): Promise<string> {
  const configured = configuredHostList(process.env.SITE_HOST);
  if (configured.length === 0) return '/site';
  const h = (await headers()).get('x-forwarded-host') ?? (await headers()).get('host') ?? '';
  return hostMatchesConfigured(configured, h) ? '' : '/site';
}

/** The marketing site's own CANONICAL host (first configured entry), when the
 *  owner has connected the real domain. */
export function siteHost(): string | null {
  return canonicalHost(process.env.SITE_HOST);
}

/** Task 87 — every public link from the marketing site INTO the shop.
 *  When the shop has its own domain (SHOP_HOST, e.g. shop.repententerprise.com)
 *  the links go there — https://shop.repententerprise.com/c/x — so the site
 *  never spawns a duplicate shop origin (two hostnames serving the storefront
 *  would split cart cookies, SEO canonicals and analytics). Without a shop
 *  domain the honest path-based routing applies: /shop, /shop/c/x.
 *  shopHref() → '/shop'; shopHref('/c/x') → '/shop/c/x'; with SHOP_HOST set
 *  → 'https://shop.repententerprise.com/' and '…/c/x'. */
export function shopHref(path = ''): string {
  const host = shopHost();
  if (host) return `https://${host}${path || '/'}`;
  return `/shop${path}`;
}

/** Staff entrance to the POS. On the site's own host, "/" is the marketing
 *  page (middleware rewrite) — so staff sign-in needs a POS address:
 *  the configured POS host when one exists, else the deployment's own
 *  production URL (VERCEL_PROJECT_PRODUCTION_URL — Vercel sets it on every
 *  production deployment, e.g. repent-enterprise-pos.vercel.app), and stays
 *  "/" in local dev where the POS IS the root. */
export function staffSignInHref(): string {
  const pos = (process.env.POS_HOST || '').trim().toLowerCase();
  if (pos) return `https://${pos}/`;
  const prod = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim().toLowerCase();
  if (prod) return `https://${prod}/`;
  return '/';
}
