// Repent Enterprise — public marketing-site data (Task 79).
// Developed and Powered by KINGSTECH PLC.
//
// The marketing site renders LIVE org data when the database is reachable
// (production on Neon): the real business name, phone, address and the shop's
// published categories — each mapped to a curated brand image. When the DB is
// NOT reachable (local dev without Postgres, a cold sandbox), it degrades to
// a fully-designed static default so the page is always beautiful and never
// errors: marketing content must not depend on database uptime.
import { listPublicCategories, resolvePublicOrg } from '@/lib/ecommerce/catalog';

/** Curated category imagery generated for the site (public/site/*.png). */
const CATEGORY_IMAGES = [
  '/site/cat-diapers.png',
  '/site/cat-feeding.png',
  '/site/cat-skincare.png',
  '/site/cat-toys.png',
  '/site/cat-maternity.png',
  '/site/cat-household.png',
] as const;

/** Fallback blurbs — the curated six cards, in display order. */
const CATEGORY_BLURBS = [
  'Premium diapers and wipes to keep your baby dry, comfortable and happy around the clock.',
  'Infant formula, baby cereals, bottles and feeding essentials from brands mothers trust.',
  'Gentle lotions, oils and skincare made especially for delicate newborn skin.',
  'Safe, colourful toys and accessories that help your baby learn, play and grow.',
  'Maternity and mother-care products to support you through every stage.',
  'Quality household goods and everyday essentials at honest prices.',
];

export type SiteCategory = {
  name: string;
  /** Link target — a live published category slug when available, else the shop home. */
  href: string;
  image: string;
  blurb: string;
};

/** Keyword → curated image index, so live categories keep a fitting photo. */
function imageFor(name: string, index: number): string {
  const n = name.toLowerCase();
  if (/(diap|napp|wipe)/.test(n)) return CATEGORY_IMAGES[0];
  if (/(feed|formula|bottle|cereal|milk|food|nurs)/.test(n)) return CATEGORY_IMAGES[1];
  if (/(skin|lotion|oil|cream|soap|bath|health|medi)/.test(n)) return CATEGORY_IMAGES[2];
  if (/(toy|play|rattle|accessor|gear|stroll|carrier)/.test(n)) return CATEGORY_IMAGES[3];
  if (/(mother|matern|nursing|pregnan|woman|lad)/.test(n)) return CATEGORY_IMAGES[4];
  if (/(house|general|home|kitchen|clean|grocer|utilit|merchand)/.test(n)) return CATEGORY_IMAGES[5];
  return CATEGORY_IMAGES[index % CATEGORY_IMAGES.length];
}

export type SiteData = {
  orgName: string;
  tagline: string;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  categories: SiteCategory[];
  /** True when the org record was actually read from the database. */
  live: boolean;
};

const FALLBACK: SiteData = {
  orgName: 'Repent Enterprise',
  tagline:
    'Mother & baby essentials and general merchandise for Ghanaian families — quality you can trust, prices you can afford.',
  phone: null,
  whatsapp: null,
  address: null,
  categories: [
    'Diapers & Wipes',
    'Formula & Feeding',
    'Baby Skincare & Health',
    'Toys & Accessories',
    'Mother & Maternity Care',
    'Household & General Goods',
  ].map((name, i) => ({
    name,
    href: '/shop',
    image: CATEGORY_IMAGES[i],
    blurb: CATEGORY_BLURBS[i],
  })),
  live: false,
};

/** Maps live published categories onto curated site cards. */
function toSiteCategories(names: { name: string; slug: string | null }[], start: number): SiteCategory[] {
  return names.map((c, i) => ({
    name: c.name,
    href: c.slug ? `/shop/c/${c.slug}` : '/shop',
    image: imageFor(c.name, start + i),
    blurb: CATEGORY_BLURBS[(start + i) % CATEGORY_BLURBS.length],
  }));
}

/**
 * Loads site data; never throws. Database failures fall back to the curated
 * static content (see header note) — a marketing page must always render.
 */
export async function getSiteData(): Promise<SiteData> {
  try {
    const org = await resolvePublicOrg();
    if (!org) return FALLBACK;
    let categories = FALLBACK.categories;
    try {
      const cats = await listPublicCategories(org.id);
      if (cats.length > 0) {
        const first = toSiteCategories(cats, 0);
        // Live categories first; curated cards fill any gap up to 6 cards.
        const rest = FALLBACK.categories.slice(first.length);
        categories = [...first, ...rest].slice(0, 6);
      }
    } catch { /* categories are enrichment, never load-bearing */ }
    return {
      ...FALLBACK,
      orgName: org.name ?? FALLBACK.orgName,
      phone: org.phone ?? null,
      whatsapp: org.phone ?? null,
      address: org.address ?? null,
      categories,
      live: true,
    };
  } catch {
    return FALLBACK;
  }
}

/** The marketing site's own host, when the owner configures the real domain. */
export function siteHost(): string | null {
  const h = (process.env.SITE_HOST || '').trim().toLowerCase();
  return h || null;
}

/** Staff entrance to the POS. On the site's own host, "/" is the marketing
 *  page (middleware rewrite) — so staff sign-in points at the configured POS
 *  host when one exists, and stays "/" in path-based/dev routing. */
export function staffSignInHref(): string {
  const pos = (process.env.POS_HOST || '').trim().toLowerCase();
  return pos ? `https://${pos}/` : '/';
}
