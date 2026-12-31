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
 * CMS blocks (settings, FAQs, testimonials, posts, nav pages) are safe reads
 * that degrade the same way: the designed copy stays when the table is empty
 * or the database is unreachable.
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
    // Task 83 — every CMS block is a SAFE read (catches its own DB errors,
    // answers empty on failure) so this aggregate can never fail the page.
    const [settings, faqRows, testimonialRows, recentPosts, navPages] = await Promise.all([
      getSiteSettings(org.id),
      listActiveFaqsSafe(org.id),
      listActiveTestimonialsSafe(org.id),
      listRecentPosts(org.id, 3),
      listNavPages(org.id),
    ]);
    return {
      ...FALLBACK,
      orgName: org.name ?? FALLBACK.orgName,
      phone: org.phone ?? null,
      whatsapp: org.phone ?? null,
      address: org.address ?? null,
      categories,
      live: true,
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

/** '' when this request is served on the configured site host (clean URLs:
 *  /blog, /pages/x — the middleware rewrites into /site/*); '/site' anywhere
 *  else (POS host, previews). The same contract shopPrefix() holds for /shop.
 *  Await headers() per request — no caching of hosts. */
export async function sitePrefix(): Promise<string> {
  const configured = siteHost();
  if (!configured) return '/site';
  const h = (await headers()).get('x-forwarded-host') ?? (await headers()).get('host') ?? '';
  const host = h.split(',')[0].trim().toLowerCase();
  return host === configured ? '' : '/site';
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
