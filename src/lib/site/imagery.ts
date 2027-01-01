// Repent Enterprise — public website imagery vocabulary (Task 85).
// Developed and Powered by KINGTECH PLC.
//
// CLIENT-SAFE (no server imports): the public site's data loader
// (src/app/site/_lib.ts) and the admin Assets panel (Website & Content →
// Assets) import this module so both spell the default imagery, the alt
// text and the keyword→picture matching EXACTLY the same way.
//
// The shop is a GENERAL retailer — provisions, books & stationery, mother &
// babycare, antenatal & postnatal and household goods — and the website's
// default imagery now tells that whole story (Task 85: the owner reported
// the site read as a baby shop). Every slot below can be REPLACED by the
// owner from the admin Assets tab (uploaded images win; these are the
// designed defaults that ship with the system).

/** Curated brand imagery generated for the site (public/site/*.png). */
export const SITE_CATEGORY_IMAGES = {
  groceries: '/site/cat-groceries.png',
  beverages: '/site/cat-beverages.png',
  books: '/site/cat-books.png',
  diapers: '/site/cat-diapers.png',
  feeding: '/site/cat-feeding.png',
  skincare: '/site/cat-skincare.png',
  toys: '/site/cat-toys.png',
  maternity: '/site/cat-maternity.png',
  household: '/site/cat-household.png',
} as const;

/** Named website asset slots the admin can replace (src/lib/site/assets). */
export const HERO_IMAGE_KEY = 'home.hero';
export const OG_IMAGE_KEY = 'social.og';
export const CATEGORY_KEY_PREFIX = 'category.';

/** The landing page's designed default hero photograph. */
export const DEFAULT_HERO_IMAGE = '/site/hero-store.png';
export const DEFAULT_HERO_ALT =
  'A bright, well-stocked Repent Enterprise shop in Ghana — shelves of provisions, books and babycare under one roof';

/** The designed default social share card. */
export const DEFAULT_OG_IMAGE = '/site/og-cover.png';
export const DEFAULT_OG_ALT =
  'Repent Enterprise — provisions, books & stationery, babycare and household goods in Ghana';

export type SiteImagerySlot = {
  key: string;
  label: string;
  hint: string;
  defaultSrc: string;
  defaultAlt: string;
  /** Aspect hint for the upload picker's preview box. */
  aspect: string;
};

/** The fixed (non-category) asset slots, in admin display order. */
export const SITE_IMAGE_SLOTS: SiteImagerySlot[] = [
  {
    key: HERO_IMAGE_KEY,
    label: 'Home hero',
    hint: 'The big photograph on the landing page. Landscape images around 1344×768 look best.',
    defaultSrc: DEFAULT_HERO_IMAGE,
    defaultAlt: DEFAULT_HERO_ALT,
    aspect: 'aspect-[7/4]',
  },
  {
    key: OG_IMAGE_KEY,
    label: 'Social share card',
    hint: 'What WhatsApp, Facebook and X show when someone shares the site. 1344×768 fits most platforms.',
    defaultSrc: DEFAULT_OG_IMAGE,
    defaultAlt: DEFAULT_OG_ALT,
    aspect: 'aspect-[7/4]',
  },
];

/**
 * One keyword family per curated picture: the SAME matching powers the
 * default card image and the default card blurb, so a live category never
 * gets a photograph from one department and copy from another. Order is
 * most-specific first (books before generic goods; babycare before the
 * broad groceries catch-all).
 */
const FAMILY_RULES: { image: string; blurb: string; re: RegExp }[] = [
  {
    image: SITE_CATEGORY_IMAGES.books,
    blurb: 'Textbooks, exercise books, pens and office supplies for students, schools and offices.',
    re: /(book|stationer|pen|pencil|paper|office|school|textbook|exercise|print|copy)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.beverages,
    blurb: 'Tea, cocoa drinks, evaporated milk and family favourites from authorised distributors.',
    re: /(beverag|drink|milo|lipton|tea|coffee|juice|soda|water|cocoa|malt)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.diapers,
    blurb: 'Diapers, wipes, feeding and bathing essentials for your baby — genuine brands, batch tracked.',
    re: /(diap|napp|wipe)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.feeding,
    blurb: 'Feeding bottles, formula and baby cereals from brands mothers trust.',
    re: /(feed|formula|bottle|cereal|nurs)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.skincare,
    blurb: 'Gentle lotions, oils and skincare made especially for delicate skin.',
    re: /(skin|lotion|oil|cream|soap|bath|hygien|health|medi)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.toys,
    blurb: 'Safe, colourful toys and accessories that help children learn, play and grow.',
    re: /(toy|play|rattle|accessor|gear|stroll|carrier|equipment|clothing|wear)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.maternity,
    blurb: 'Maternity essentials, postnatal care and breastfeeding accessories for every stage.',
    re: /(mother|matern|antenatal|postnatal|pregnan|breastfeed|nursing|woman|lad)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.household,
    blurb: 'Soaps, cleaning supplies and the everyday goods that keep a Ghanaian home running.',
    re: /(house|general|home|kitchen|clean|grocer|utilit|merchand|detergent)/,
  },
  {
    image: SITE_CATEGORY_IMAGES.groceries,
    blurb: 'Rice, cooking oil, canned and packaged foods — everyday provisions at honest prices.',
    re: /(provision|grocer|rice|grain|oil|canned|packaged|food|flour|sugar|spice|sauce|paste|milk|dairy|bread)/,
  },
];

function familyFor(name: string, index: number) {
  const n = name.toLowerCase();
  return FAMILY_RULES.find((r) => r.re.test(n)) ?? {
    image: Object.values(SITE_CATEGORY_IMAGES)[index % Object.values(SITE_CATEGORY_IMAGES).length],
    blurb: 'Quality goods at honest prices.',
  };
}

/** The curated photograph for a live category name (keyword-matched). */
export function defaultImageForCategory(name: string, index: number): string {
  return familyFor(name, index).image;
}

/** The designed card copy for a live category name (same keyword family). */
export function defaultBlurbForCategory(name: string, index: number): string {
  return familyFor(name, index).blurb;
}

/**
 * The six designed department cards (fallback + gap fillers). These mirror
 * the real shop — a general Ghanaian retailer — rather than any single
 * department: provisions, beverages, books & stationery, mother & babycare,
 * antenatal & postnatal, and household essentials.
 */
export const DEFAULT_DEPARTMENTS: { name: string; image: string; blurb: string }[] = [
  { name: 'Provisions & Groceries', image: SITE_CATEGORY_IMAGES.groceries, blurb: defaultBlurbForCategory('groceries', 0) },
  { name: 'Drinks & Beverages', image: SITE_CATEGORY_IMAGES.beverages, blurb: defaultBlurbForCategory('beverages', 1) },
  { name: 'Books & Stationery', image: SITE_CATEGORY_IMAGES.books, blurb: defaultBlurbForCategory('books', 2) },
  { name: 'Mother & Babycare', image: SITE_CATEGORY_IMAGES.diapers, blurb: defaultBlurbForCategory('diapers', 3) },
  { name: 'Antenatal & Postnatal', image: SITE_CATEGORY_IMAGES.maternity, blurb: defaultBlurbForCategory('maternity', 4) },
  { name: 'Household Essentials', image: SITE_CATEGORY_IMAGES.household, blurb: defaultBlurbForCategory('household', 5) },
];
