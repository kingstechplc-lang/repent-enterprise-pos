// Repent Enterprise — public website CMS service layer (Task 83).
// Developed and Powered by KINGTECH PLC.
//
// One module owns every website-content rule so the admin API routes and the
// public server components share EXACTLY the same validation, defaults and
// honest-fallback behaviour:
//   - Enum-like fields (status, post type, message status) are Strings,
//     validated here (the schema's convention).
//   - Slugs reuse the storefront's slugify/isValidSlug (one spelling).
//     Collisions are auto-deduplicated (-2, -3 …) so an editor never loses
//     work; the saved slug is returned to the caller.
//   - Read paths for the PUBLIC site are SAFE: they catch database errors and
//     answer empty/default data — a marketing page must always render (the
//     Task 79 contract). Admin paths throw honestly (the API route wrapper
//     turns errors into envelopes).
//   - Written content is the OWNER's: nothing here fabricates demo copy. The
//     seed's demo rows are clearly marked in prisma/seed.ts.
import { db } from '@/lib/db';
import { ApiError } from '@/lib/api';
import { isValidSlug, slugify } from '@/lib/ecommerce/catalog';

// ---------------------------------------------------------------------------
// Vocabulary (schema convention: enum-like Strings, validated here)
// ---------------------------------------------------------------------------

export const POST_TYPES = ['POST', 'ANNOUNCEMENT', 'GUIDE'] as const;
export type PostType = (typeof POST_TYPES)[number];

export const POST_STATUSES = ['DRAFT', 'SCHEDULED', 'PUBLISHED'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const MESSAGE_STATUSES = ['NEW', 'READ', 'ARCHIVED'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export function isPostType(v: unknown): v is PostType {
  return typeof v === 'string' && (POST_TYPES as readonly string[]).includes(v);
}
export function isPostStatus(v: unknown): v is PostStatus {
  return typeof v === 'string' && (POST_STATUSES as readonly string[]).includes(v);
}
export function isMessageStatus(v: unknown): v is MessageStatus {
  return typeof v === 'string' && (MESSAGE_STATUSES as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// Limits & field helpers
// ---------------------------------------------------------------------------

export const LIMITS = {
  title: 160,
  excerpt: 400,
  body: 50_000,
  coverImage: 500,
  tagsEach: 24,
  tagCount: 8,
  authorName: 80,
  name: 80,
  area: 60,
  question: 300,
  answer: 2000,
  quote: 600,
  navLabel: 40,
  subject: 200,
  message: 4000,
  email: 254,
  phone: 40,
  announcement: 160,
  heroTitle: 120,
  heroSubtitle: 400,
  openingHours: 300,
} as const;

function text(raw: unknown, max: number, { required = false } = {}): string {
  if (raw === null || raw === undefined) {
    if (required) throw new ApiError(400, 'VALIDATION_ERROR', 'This field is required.');
    return '';
  }
  if (typeof raw !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', 'A text value was expected.');
  const v = raw.trim().replace(/\s+/g, ' ');
  if (required && v.length === 0) throw new ApiError(400, 'VALIDATION_ERROR', 'This field is required.');
  return v.slice(0, max);
}

function lines(raw: unknown, max: number, { required = false } = {}): string {
  // For bodies/answers where paragraph structure matters: collapse spaces but
  // keep newlines (multi-paragraph answers, markdown blocks).
  if (raw === null || raw === undefined) {
    if (required) throw new ApiError(400, 'VALIDATION_ERROR', 'This field is required.');
    return '';
  }
  if (typeof raw !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', 'A text value was expected.');
  const v = raw
    .split(/\n/)
    .map((l) => l.replace(/[ \t]+/g, ' ').replace(/\s+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
  if (required && v.trim().length === 0) throw new ApiError(400, 'VALIDATION_ERROR', 'This field is required.');
  return v.slice(0, max);
}

/** Comma-separated tags → clean lowercase array (deduped, bounded). */
export function parseTags(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((t) => t.trim().toLowerCase().replace(/\s+/g, '-'))
        .filter(Boolean)
        .map((t) => t.slice(0, LIMITS.tagsEach))
    )
  ).slice(0, LIMITS.tagCount);
}

export function formatTags(tags: string): string {
  return parseTags(tags).join(', ');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function isEmail(v: string): boolean {
  return v.length <= LIMITS.email && EMAIL_RE.test(v);
}

// ---------------------------------------------------------------------------
// Posts (blog / announcements / guides)
// ---------------------------------------------------------------------------

export type PostRow = {
  id: string;
  type: PostType;
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  coverImage: string | null;
  tags: string;
  authorName: string;
  status: PostStatus;
  featured: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Computed, not stored — honest reading time from the word count. */
  readMinutes: number;
};

type PostDb = {
  id: string; type: string; title: string; slug: string; excerpt: string; body: string;
  coverImage: string | null; tags: string; authorName: string; status: string;
  featured: boolean; publishedAt: Date | null; createdAt: Date; updatedAt: Date;
};

/** Honest reading time: word count / 200 wpm, minimum 1 for anything real. */
export function readingMinutes(body: string): number {
  const words = body.split(/\s+/).filter(Boolean).length;
  return words === 0 ? 0 : Math.max(1, Math.round(words / 200));
}

function toPostRow(p: PostDb): PostRow {
  return {
    id: p.id,
    type: (isPostType(p.type) ? p.type : 'POST'),
    title: p.title,
    slug: p.slug,
    excerpt: p.excerpt,
    body: p.body,
    coverImage: p.coverImage,
    tags: p.tags,
    authorName: p.authorName,
    status: (isPostStatus(p.status) ? p.status : 'DRAFT'),
    featured: p.featured,
    publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    readMinutes: readingMinutes(p.body),
  };
}

/** Auto-deduplicates a slug within the org so saves never collide. */
async function uniquePostSlug(orgId: string, base: string, ignoreId?: string): Promise<string> {
  let slug = base;
  for (let i = 2; i < 200; i++) {
    const clash = await db.sitePost.findFirst({
      where: { orgId, slug },
      select: { id: true },
    });
    if (!clash || clash.id === ignoreId) return slug;
    slug = `${base}-${i}`;
  }
  throw new ApiError(409, 'SLUG_EXHAUSTED', 'Could not find a free slug for this post.');
}

export type PostInput = {
  type?: unknown;
  title?: unknown;
  slug?: unknown;
  excerpt?: unknown;
  body?: unknown;
  coverImage?: unknown;
  tags?: unknown;
  authorName?: unknown;
  status?: unknown;
  featured?: unknown;
  publishedAt?: unknown; // ISO string - explicit backdating allowed; required + future when status is SCHEDULED (Task 84)
};

async function postFields(
  orgId: string,
  input: PostInput,
  existing?: { id: string; title: string; slug: string; publishedAt: Date | null }
) {
  // Partial updates (e.g. a quick publish from the table) send only the
  // fields they change: a title is required only when none exists yet.
  const title = input.title === undefined && existing ? existing.title : text(input.title, LIMITS.title, { required: true });
  const requestedSlug = typeof input.slug === 'string' ? input.slug.trim() : '';
  const slugFrom = requestedSlug || (input.title === undefined && existing ? existing.slug : title);
  let baseSlug = slugify(slugFrom);
  if (!isValidSlug(baseSlug)) {
    throw new ApiError(
      400,
      'INVALID_SLUG',
      requestedSlug
        ? 'The slug must be lowercase letters, numbers and hyphens (2\u2013120 chars).'
        : 'This title cannot produce a valid slug \u2014 please write one.'
    );
  }
  if (!requestedSlug && existing && slugFrom === existing.slug) {
    baseSlug = existing.slug; // unchanged slug — still verified for uniqueness below
  }
  const slug = await uniquePostSlug(orgId, baseSlug, existing?.id);
  const status = input.status === undefined && existing ? undefined : (isPostStatus(input.status) ? input.status : undefined);
  if (input.status !== undefined && !status) {
    throw new ApiError(400, 'INVALID_STATUS', 'Status must be DRAFT, SCHEDULED or PUBLISHED.');
  }
  const featured = input.featured === undefined && existing ? undefined : input.featured === true;
  const publishedAt =
    input.publishedAt instanceof Date || typeof input.publishedAt === 'string'
      ? new Date(input.publishedAt as string)
      : undefined;
  if (publishedAt !== undefined && (Number.isNaN(publishedAt.getTime()) || publishedAt.getFullYear() < 2000)) {
    throw new ApiError(400, 'INVALID_DATE', 'The publish date is not a valid date.');
  }
  return {
    title,
    slug,
    type: isPostType(input.type) ? input.type : existing ? undefined : 'POST',
    excerpt: input.excerpt === undefined && existing ? undefined : lines(input.excerpt, LIMITS.excerpt),
    body: input.body === undefined && existing ? undefined : lines(input.body, LIMITS.body),
    coverImage:
      input.coverImage === undefined && existing ? undefined : text(input.coverImage, LIMITS.coverImage) || null,
    tags: input.tags === undefined && existing ? undefined : formatTags(typeof input.tags === 'string' ? input.tags : ''),
    authorName: input.authorName === undefined && existing ? undefined : text(input.authorName, LIMITS.authorName),
    status,
    featured,
    publishedAt,
  };
}

// ---------------- Public reads (SAFE: never throw) --------------------------

/** A post as the PUBLIC site renders it: tags parsed into a list. */
export type PublicPost = Omit<PostRow, 'tags'> & { tags: string[] };

function withTagList(p: PostRow): PublicPost {
  // Trim per tag: stored strings may come from direct DB writes (e.g. the
  // seed) with spaces after commas — the public chips/links must stay clean.
  return {
    ...p,
    tags: p.tags ? p.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
  };
}

/**
 * Task 84 — a post is LIVE on the public site when it is PUBLISHED and its
 * publish moment has arrived (or was never stamped) — AND when a SCHEDULED
 * post's go-live moment has passed, even if no admin view has flipped its
 * badge yet (listPosts converges the status). Every public read composes
 * this gate, so scheduled publishing needs no cron: the gate is evaluated
 * at request time and the post appears on the website by itself.
 */
function livePostWhere(orgId: string) {
  const now = new Date();
  return {
    orgId,
    OR: [
      { status: 'PUBLISHED' as const, publishedAt: null },
      { status: 'PUBLISHED' as const, publishedAt: { lte: now } },
      { status: 'SCHEDULED' as const, publishedAt: { lte: now } },
    ],
  };
}

export async function listPublishedPosts(
  orgId: string,
  opts: { q?: string; tag?: string; page?: number; perPage?: number } = {}
): Promise<{ items: PublicPost[]; total: number; page: number; totalPages: number }> {
  const perPage = Math.min(Math.max(opts.perPage ?? 9, 1), 24);
  const page = Math.max(opts.page ?? 1, 1);
  const q = (opts.q ?? '').trim().toLowerCase();
  const tag = (opts.tag ?? '').trim().toLowerCase();
  const where = {
    orgId,
    // Task 84: the time gate AND the search filter must BOTH hold — a plain
    // spread of the search OR would clobber the gate's OR (future-dated
    // posts would leak into search results).
    AND: [
      { OR: livePostWhere(orgId).OR },
      ...(q
        ? [{
            OR: [
              { title: { contains: q } },
              { excerpt: { contains: q } },
              { body: { contains: q } },
              { tags: { contains: q } },
            ],
          }]
        : []),
    ],
    ...(tag ? { tags: { contains: tag } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.sitePost.findMany({
      where,
      orderBy: [{ featured: 'desc' }, { publishedAt: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * perPage,
      take: perPage,
    }),
    db.sitePost.count({ where }),
  ]);
  return {
    items: rows.map(toPostRow).map(withTagList),
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

export async function getPublishedPostBySlug(orgId: string, slug: string): Promise<PublicPost | null> {
  try {
    const row = await db.sitePost.findFirst({ where: { ...livePostWhere(orgId), slug } });
    if (!row) return null;
    return withTagList(toPostRow(row));
  } catch {
    return null; // safe read: a broken database answers "no post", never a 500 page
  }
}

export async function listRecentPosts(orgId: string, limit = 3): Promise<PublicPost[]> {
  try {
    const rows = await db.sitePost.findMany({
      where: { ...livePostWhere(orgId) },
      orderBy: [{ featured: 'desc' }, { publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(Math.max(limit, 1), 6),
    });
    return rows.map(toPostRow).map(withTagList);
  } catch {
    return [];
  }
}

/** Same-tag first, then freshest — 3 honest suggestions, never the post itself. */
export async function listRelatedPosts(orgId: string, post: PublicPost, limit = 3): Promise<PublicPost[]> {
  try {
    const rows = await db.sitePost.findMany({
      where: { ...livePostWhere(orgId), slug: { not: post.slug } },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 12,
    });
    const all = rows.map(toPostRow).map(withTagList);
    const tagSet = new Set(post.tags);
    const sameTag = all.filter((p) => p.tags.some((t) => tagSet.has(t)));
    const rest = all.filter((p) => !sameTag.includes(p));
    return [...sameTag, ...rest].slice(0, Math.max(limit, 1));
  } catch {
    return [];
  }
}

/** Distinct tags across published posts (for the blog filter chips). SAFE. */
export async function listPostTags(orgId: string): Promise<string[]> {
  try {
    const rows = await db.sitePost.findMany({
      where: { ...livePostWhere(orgId), tags: { not: '' } },
      select: { tags: true },
    });
    const set = new Set<string>();
    for (const r of rows) for (const t of r.tags.split(',')) if (t.trim()) set.add(t.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b)).slice(0, 24);
  } catch {
    return [];
  }
}

// ---------------- Admin CRUD (honest errors) ---------------------------------

export async function listPosts(
  orgId: string,
  opts: { status?: string; type?: string; q?: string } = {}
): Promise<PostRow[]> {
  // Task 84 — opportunist sweep: scheduled posts whose go-live moment has
  // arrived become PUBLISHED the next time an admin opens the Posts tab.
  // Public visibility never depends on this (the reads above gate by time);
  // the sweep just converges the badge the owner sees.
  try {
    await db.sitePost.updateMany({
      where: { orgId, status: 'SCHEDULED', publishedAt: { lte: new Date() } },
      data: { status: 'PUBLISHED' },
    });
  } catch { /* listing must never fail because the sweep did */ }
  const q = (opts.q ?? '').trim().toLowerCase();
  const where = {
    orgId,
    ...(isPostStatus(opts.status) ? { status: opts.status } : {}),
    ...(isPostType(opts.type) ? { type: opts.type } : {}),
    ...(q ? { OR: [{ title: { contains: q } }, { slug: { contains: q } }, { tags: { contains: q } }] } : {}),
  };
  const rows = await db.sitePost.findMany({
    where,
    orderBy: [{ featured: 'desc' }, { updatedAt: 'desc' }],
  });
  return rows.map(toPostRow);
}

export async function createPost(orgId: string, input: PostInput): Promise<PostRow> {
  const f = await postFields(orgId, input);
  const now = new Date();
  // Task 84 scheduling rules — SCHEDULED needs a future moment; PUBLISHED
  // refuses a future date (that is what SCHEDULED exists for).
  if (f.status === 'SCHEDULED') {
    if (!f.publishedAt) {
      throw new ApiError(400, 'SCHEDULE_NEEDS_DATE', 'Pick when the post should go live on the website.');
    }
    if (f.publishedAt.getTime() <= now.getTime()) {
      throw new ApiError(400, 'SCHEDULE_IN_PAST', 'That go-live time is already in the past — publish it now instead, or pick a later time.');
    }
  }
  if (f.status === 'PUBLISHED' && f.publishedAt && f.publishedAt.getTime() > now.getTime() + 5 * 60_000) {
    throw new ApiError(400, 'FUTURE_PUBLISH_DATE', 'That publish date is in the future — choose Scheduled and the post will go live by itself then.');
  }
  const row = await db.sitePost.create({
    data: {
      orgId,
      type: f.type ?? 'POST',
      title: f.title,
      slug: f.slug,
      excerpt: f.excerpt ?? '',
      body: f.body ?? '',
      coverImage: f.coverImage ?? null,
      tags: f.tags ?? '',
      authorName: f.authorName ?? '',
      status: f.status ?? 'DRAFT',
      featured: f.featured ?? false,
      publishedAt: f.status === 'PUBLISHED' ? (f.publishedAt ?? now) : f.publishedAt ?? null,
    },
  });
  return toPostRow(row);
}

export async function updatePost(orgId: string, id: string, input: PostInput): Promise<PostRow> {
  const existing = await db.sitePost.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That post no longer exists.');
  const f = await postFields(orgId, input, {
    id: existing.id,
    title: existing.title,
    slug: existing.slug,
    publishedAt: existing.publishedAt,
  });
  const publishing = f.status === 'PUBLISHED' && existing.status !== 'PUBLISHED';
  const scheduling = f.status === 'SCHEDULED';
  const now = new Date();
  // Task 84 scheduling rules (same spelling as createPost, plus the
  // resulting-live check: moving a live post's date into the future is
  // scheduling by another name — refuse it with the honest message).
  if (scheduling) {
    if (!f.publishedAt) {
      throw new ApiError(400, 'SCHEDULE_NEEDS_DATE', 'Pick when the post should go live on the website.');
    }
    if (f.publishedAt.getTime() <= now.getTime()) {
      throw new ApiError(400, 'SCHEDULE_IN_PAST', 'That go-live time is already in the past — publish it now instead, or pick a later time.');
    }
  }
  const resultingLive = f.status === 'PUBLISHED' || (f.status === undefined && existing.status === 'PUBLISHED');
  if (resultingLive && f.publishedAt && f.publishedAt.getTime() > now.getTime() + 5 * 60_000) {
    throw new ApiError(400, 'FUTURE_PUBLISH_DATE', 'That publish date is in the future — choose Scheduled and the post will go live by itself then.');
  }
  const row = await db.sitePost.update({
    where: { id },
    data: {
      ...(f.title !== undefined ? { title: f.title } : {}),
      ...(f.slug !== undefined ? { slug: f.slug } : {}),
      ...(f.type !== undefined ? { type: f.type } : {}),
      ...(f.excerpt !== undefined ? { excerpt: f.excerpt } : {}),
      ...(f.body !== undefined ? { body: f.body } : {}),
      ...(f.coverImage !== undefined ? { coverImage: f.coverImage } : {}),
      ...(f.tags !== undefined ? { tags: f.tags } : {}),
      ...(f.authorName !== undefined ? { authorName: f.authorName } : {}),
      ...(f.status !== undefined ? { status: f.status } : {}),
      ...(f.featured !== undefined ? { featured: f.featured } : {}),
      // First publish stamps publishedAt (editable on the way in); later edits
      // keep the original date. Task 84: publishing a SCHEDULED post means
      // NOW — its future moment is never kept, and a stale future date on a
      // draft never survives a publish either.
      ...(publishing ? { publishedAt: f.publishedAt ?? (existing.publishedAt && existing.publishedAt <= now ? existing.publishedAt : now) } : {}),
      // Scheduling stores the validated future moment as the go-live time.
      ...(scheduling ? { publishedAt: f.publishedAt } : {}),
      ...(f.publishedAt !== undefined ? { publishedAt: f.publishedAt } : {}),
    },
  });
  return toPostRow(row);
}

export async function deletePost(orgId: string, id: string): Promise<void> {
  const existing = await db.sitePost.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That post no longer exists.');
  await db.sitePost.delete({ where: { id } });
}

// ---------------------------------------------------------------------------
// Custom pages
// ---------------------------------------------------------------------------

export type PageRow = {
  id: string;
  title: string;
  slug: string;
  navLabel: string;
  showInNav: boolean;
  sortOrder: number;
  body: string;
  status: PostStatus;
  createdAt: string;
  updatedAt: string;
};

type PageDb = {
  id: string; title: string; slug: string; navLabel: string; showInNav: boolean;
  sortOrder: number; body: string; status: string; createdAt: Date; updatedAt: Date;
};

function toPageRow(p: PageDb): PageRow {
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    navLabel: p.navLabel,
    showInNav: p.showInNav,
    sortOrder: p.sortOrder,
    body: p.body,
    status: isPostStatus(p.status) ? p.status : 'DRAFT',
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

async function uniquePageSlug(orgId: string, base: string, ignoreId?: string): Promise<string> {
  let slug = base;
  for (let i = 2; i < 200; i++) {
    const clash = await db.sitePage.findFirst({ where: { orgId, slug }, select: { id: true } });
    if (!clash || clash.id === ignoreId) return slug;
    slug = `${base}-${i}`;
  }
  throw new ApiError(409, 'SLUG_EXHAUSTED', 'Could not find a free slug for this page.');
}

/** Slugs that would shadow real website routes are refused. */
const RESERVED_PAGE_SLUGS = new Set(['blog', 'shop', 'site', 'admin', 'api', 'brand', 'feed', 'pages', 'icons']);

export async function createPage(
  orgId: string,
  input: { title?: unknown; slug?: unknown; navLabel?: unknown; showInNav?: unknown; sortOrder?: unknown; body?: unknown; status?: unknown }
): Promise<PageRow> {
  const title = text(input.title, LIMITS.title, { required: true });
  const base = typeof input.slug === 'string' && input.slug.trim() ? slugify(input.slug) : slugify(title);
  if (!isValidSlug(base)) {
    throw new ApiError(400, 'INVALID_SLUG', 'The slug must be lowercase letters, numbers and hyphens (2–120 chars).');
  }
  if (RESERVED_PAGE_SLUGS.has(base)) {
    throw new ApiError(400, 'RESERVED_SLUG', `"${base}" is reserved by the website itself — please pick another slug.`);
  }
  const slug = await uniquePageSlug(orgId, base);
  const row = await db.sitePage.create({
    data: {
      orgId,
      title,
      slug,
      navLabel: text(input.navLabel, LIMITS.navLabel),
      showInNav: input.showInNav === true,
      sortOrder: Number.isInteger(input.sortOrder) ? (input.sortOrder as number) : 0,
      body: lines(input.body, LIMITS.body),
      status: isPostStatus(input.status) ? input.status : 'DRAFT',
    },
  });
  return toPageRow(row);
}

export async function updatePage(
  orgId: string,
  id: string,
  input: { title?: unknown; slug?: unknown; navLabel?: unknown; showInNav?: unknown; sortOrder?: unknown; body?: unknown; status?: unknown }
): Promise<PageRow> {
  const existing = await db.sitePage.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That page no longer exists.');
  const title = input.title === undefined ? undefined : text(input.title, LIMITS.title, { required: true });
  let slug: string | undefined;
  if (input.slug !== undefined && input.slug !== existing.slug) {
    const base = slugify(String(input.slug));
    if (!isValidSlug(base)) {
      throw new ApiError(400, 'INVALID_SLUG', 'The slug must be lowercase letters, numbers and hyphens (2–120 chars).');
    }
    if (RESERVED_PAGE_SLUGS.has(base)) {
      throw new ApiError(400, 'RESERVED_SLUG', `"${base}" is reserved by the website itself — please pick another slug.`);
    }
    slug = await uniquePageSlug(orgId, base, existing.id);
  }
  if (input.status !== undefined && !isPostStatus(input.status)) {
    throw new ApiError(400, 'INVALID_STATUS', 'Status must be DRAFT or PUBLISHED.');
  }
  const row = await db.sitePage.update({
    where: { id },
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(slug !== undefined ? { slug } : {}),
      ...(input.navLabel === undefined ? {} : { navLabel: text(input.navLabel, LIMITS.navLabel) }),
      ...(input.showInNav === undefined ? {} : { showInNav: input.showInNav === true }),
      ...(input.sortOrder === undefined
        ? {}
        : { sortOrder: Number.isInteger(input.sortOrder) ? (input.sortOrder as number) : 0 }),
      ...(input.body === undefined ? {} : { body: lines(input.body, LIMITS.body) }),
      ...(input.status === undefined ? {} : { status: input.status }),
    },
  });
  return toPageRow(row);
}

export async function deletePage(orgId: string, id: string): Promise<void> {
  const existing = await db.sitePage.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That page no longer exists.');
  await db.sitePage.delete({ where: { id } });
}

export async function listPages(orgId: string): Promise<PageRow[]> {
  const rows = await db.sitePage.findMany({ where: { orgId }, orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }] });
  return rows.map(toPageRow);
}

// ---------------- Public page reads (SAFE) ------------------------------------

export async function getPublishedPageBySlug(orgId: string, slug: string): Promise<PageRow | null> {
  try {
    const row = await db.sitePage.findFirst({ where: { orgId, slug, status: 'PUBLISHED' } });
    return row ? toPageRow(row) : null;
  } catch {
    return null;
  }
}

export type NavPage = { slug: string; label: string; sortOrder: number };

/** Pages the owner chose to show in the public navigation. SAFE. */
export async function listNavPages(orgId: string): Promise<NavPage[]> {
  try {
    const rows = await db.sitePage.findMany({
      where: { orgId, status: 'PUBLISHED', showInNav: true },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
      select: { slug: true, navLabel: true, title: true, sortOrder: true },
    });
    return rows.map((r) => ({ slug: r.slug, label: r.navLabel || r.title, sortOrder: r.sortOrder }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// FAQs & testimonials (landing-page content)
// ---------------------------------------------------------------------------

export type FaqRow = { id: string; question: string; answer: string; sortOrder: number; isActive: boolean; updatedAt: string };
export type TestimonialRow = {
  id: string; name: string; area: string; quote: string; rating: number; sortOrder: number; isActive: boolean; updatedAt: string;
};

export async function listFaqs(orgId: string, onlyActive = false): Promise<FaqRow[]> {
  const rows = await db.siteFaq.findMany({
    where: { orgId, ...(onlyActive ? { isActive: true } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    question: r.question,
    answer: r.answer,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function createFaq(
  orgId: string,
  input: { question?: unknown; answer?: unknown; sortOrder?: unknown; isActive?: unknown }
): Promise<FaqRow> {
  const question = text(input.question, LIMITS.question, { required: true });
  const answer = lines(input.answer, LIMITS.answer, { required: true });
  const row = await db.siteFaq.create({
    data: {
      orgId,
      question,
      answer,
      sortOrder: Number.isInteger(input.sortOrder) ? (input.sortOrder as number) : 0,
      isActive: input.isActive === undefined ? true : input.isActive === true,
    },
  });
  return {
    id: row.id,
    question,
    answer,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateFaq(
  orgId: string,
  id: string,
  input: { question?: unknown; answer?: unknown; sortOrder?: unknown; isActive?: unknown }
): Promise<FaqRow> {
  const existing = await db.siteFaq.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That FAQ no longer exists.');
  const row = await db.siteFaq.update({
    where: { id },
    data: {
      ...(input.question === undefined ? {} : { question: text(input.question, LIMITS.question, { required: true }) }),
      ...(input.answer === undefined ? {} : { answer: lines(input.answer, LIMITS.answer, { required: true }) }),
      ...(input.sortOrder === undefined ? {} : { sortOrder: Number.isInteger(input.sortOrder) ? (input.sortOrder as number) : 0 }),
      ...(input.isActive === undefined ? {} : { isActive: input.isActive === true }),
    },
  });
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteFaq(orgId: string, id: string): Promise<void> {
  const existing = await db.siteFaq.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That FAQ no longer exists.');
  await db.siteFaq.delete({ where: { id } });
}

/** Active FAQs for the landing page + JSON-LD. SAFE. */
export async function listActiveFaqsSafe(orgId: string): Promise<FaqRow[]> {
  try {
    return await listFaqs(orgId, true);
  } catch {
    return [];
  }
}

export async function listTestimonials(orgId: string, onlyActive = false): Promise<TestimonialRow[]> {
  const rows = await db.siteTestimonial.findMany({
    where: { orgId, ...(onlyActive ? { isActive: true } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id, name: r.name, area: r.area, quote: r.quote, rating: r.rating,
    sortOrder: r.sortOrder, isActive: r.isActive, updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function createTestimonial(
  orgId: string,
  input: { name?: unknown; area?: unknown; quote?: unknown; rating?: unknown; sortOrder?: unknown; isActive?: unknown }
): Promise<TestimonialRow> {
  const name = text(input.name, LIMITS.name, { required: true });
  const quote = lines(input.quote, LIMITS.quote, { required: true });
  const ratingRaw = Math.round(Number(input.rating ?? 5));
  if (Number.isNaN(ratingRaw)) throw new ApiError(400, 'VALIDATION_ERROR', 'Rating must be 1–5.');
  const rating = Math.min(Math.max(ratingRaw, 1), 5);
  const row = await db.siteTestimonial.create({
    data: {
      orgId,
      name,
      area: text(input.area, LIMITS.area),
      quote,
      rating,
      sortOrder: Number.isInteger(input.sortOrder) ? (input.sortOrder as number) : 0,
      isActive: input.isActive === undefined ? true : input.isActive === true,
    },
  });
  return {
    id: row.id, name, area: row.area, quote, rating, sortOrder: row.sortOrder,
    isActive: row.isActive, updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateTestimonial(
  orgId: string,
  id: string,
  input: { name?: unknown; area?: unknown; quote?: unknown; rating?: unknown; sortOrder?: unknown; isActive?: unknown }
): Promise<TestimonialRow> {
  const existing = await db.siteTestimonial.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That testimonial no longer exists.');
  let rating: number | undefined;
  if (input.rating !== undefined) {
    const r = Math.round(Number(input.rating));
    if (Number.isNaN(r)) throw new ApiError(400, 'VALIDATION_ERROR', 'Rating must be 1–5.');
    rating = Math.min(Math.max(r, 1), 5);
  }
  const row = await db.siteTestimonial.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: text(input.name, LIMITS.name, { required: true }) }),
      ...(input.area === undefined ? {} : { area: text(input.area, LIMITS.area) }),
      ...(input.quote === undefined ? {} : { quote: lines(input.quote, LIMITS.quote, { required: true }) }),
      ...(rating === undefined ? {} : { rating }),
      ...(input.sortOrder === undefined ? {} : { sortOrder: Number.isInteger(input.sortOrder) ? (input.sortOrder as number) : 0 }),
      ...(input.isActive === undefined ? {} : { isActive: input.isActive === true }),
    },
  });
  return {
    id: row.id, name: row.name, area: row.area, quote: row.quote, rating: row.rating,
    sortOrder: row.sortOrder, isActive: row.isActive, updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteTestimonial(orgId: string, id: string): Promise<void> {
  const existing = await db.siteTestimonial.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That testimonial no longer exists.');
  await db.siteTestimonial.delete({ where: { id } });
}

export async function listActiveTestimonialsSafe(orgId: string): Promise<TestimonialRow[]> {
  try {
    return await listTestimonials(orgId, true);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Contact-form inbox + newsletter subscribers
// ---------------------------------------------------------------------------

export type MessageRow = {
  id: string; name: string; email: string; phone: string; subject: string; message: string;
  status: MessageStatus; createdAt: string;
};

type MessageDb = {
  id: string; name: string; email: string; phone: string; subject: string; message: string;
  status: string; createdAt: Date;
};

function toMessageRow(m: MessageDb): MessageRow {
  return {
    id: m.id,
    name: m.name,
    email: m.email,
    phone: m.phone,
    subject: m.subject,
    message: m.message,
    status: isMessageStatus(m.status) ? m.status : 'NEW',
    createdAt: m.createdAt.toISOString(),
  };
}

export async function listMessages(orgId: string, status?: string): Promise<MessageRow[]> {
  const rows = await db.siteMessage.findMany({
    where: { orgId, ...(isMessageStatus(status) ? { status } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map(toMessageRow);
}

/** Public submission — the only writer without a session. */
export async function createSiteMessage(
  orgId: string,
  input: { name?: unknown; email?: unknown; phone?: unknown; subject?: unknown; message?: unknown }
): Promise<MessageRow> {
  const name = text(input.name, LIMITS.name, { required: true });
  const message = lines(input.message, LIMITS.message, { required: true });
  if (message.length < 10) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please tell us a little more — at least 10 characters.');
  }
  const emailRaw = text(input.email, LIMITS.email);
  if (emailRaw && !isEmail(emailRaw)) {
    throw new ApiError(400, 'INVALID_EMAIL', 'That email address does not look right — please check it.');
  }
  const row = await db.siteMessage.create({
    data: {
      orgId,
      name,
      email: emailRaw,
      phone: text(input.phone, LIMITS.phone),
      subject: text(input.subject, LIMITS.subject),
      message,
      status: 'NEW',
    },
  });
  return toMessageRow(row);
}

export async function updateMessageStatus(orgId: string, id: string, status: string): Promise<MessageRow> {
  if (!isMessageStatus(status)) throw new ApiError(400, 'INVALID_STATUS', 'Status must be NEW, READ or ARCHIVED.');
  const existing = await db.siteMessage.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That message no longer exists.');
  const row = await db.siteMessage.update({ where: { id }, data: { status } });
  return toMessageRow(row);
}

export async function deleteMessage(orgId: string, id: string): Promise<void> {
  const existing = await db.siteMessage.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That message no longer exists.');
  await db.siteMessage.delete({ where: { id } });
}

export type SubscriberRow = {
  id: string; email: string; name: string; source: string; unsubscribedAt: string | null; createdAt: string;
};

export async function listSubscribers(orgId: string): Promise<SubscriberRow[]> {
  const rows = await db.siteSubscriber.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 500 });
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    source: r.source,
    unsubscribedAt: r.unsubscribedAt ? r.unsubscribedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Public subscription — upserts; re-subscribing an opted-out address is an
 *  explicit new consent, so the row is re-armed and the date cleared. */
export async function subscribeSiteEmail(
  orgId: string,
  rawEmail: unknown,
  rawName?: unknown,
  source = 'site'
): Promise<{ outcome: 'subscribed' | 'resubscribed' | 'active' }> {
  const email = text(rawEmail, LIMITS.email, { required: true }).toLowerCase();
  if (!isEmail(email)) {
    throw new ApiError(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
  }
  const existing = await db.siteSubscriber.findUnique({ where: { orgId_email: { orgId, email } } });
  if (!existing) {
    await db.siteSubscriber.create({
      data: { orgId, email, name: text(rawName, LIMITS.name), source: source.slice(0, 40) },
    });
    return { outcome: 'subscribed' };
  }
  if (existing.unsubscribedAt) {
    await db.siteSubscriber.update({
      where: { id: existing.id },
      data: { unsubscribedAt: null, source: source.slice(0, 40) },
    });
    return { outcome: 'resubscribed' };
  }
  return { outcome: 'active' };
}

export async function deleteSubscriber(orgId: string, id: string): Promise<void> {
  const existing = await db.siteSubscriber.findFirst({ where: { id, orgId } });
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'That subscriber no longer exists.');
  await db.siteSubscriber.delete({ where: { id } });
}

// ---------------------------------------------------------------------------
// Site presentation settings (the established JSON Setting row pattern —
// the same shape shop_home uses; see src/lib/ecommerce/home-content.ts)
// ---------------------------------------------------------------------------

export const SITE_CONTENT_SETTING_KEY = 'site_content';

export interface SiteContentSettings {
  /** Gold announcement strip across the top (null → the designed default). */
  announcement: string | null;
  /** Hero H1 (null → the designed gradient headline). */
  heroTitle: string | null;
  /** Hero paragraph (null → the designed copy). */
  heroSubtitle: string | null;
  /** Opening-hours card text (null → the designed copy). */
  openingHours: string | null;
}

export const DEFAULT_SITE_CONTENT: SiteContentSettings = {
  announcement: null,
  heroTitle: null,
  heroSubtitle: null,
  openingHours: null,
};

function cleanSetting(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/\s+/g, ' ');
  return v === '' ? null : v.slice(0, max);
}

/** SAFE read — DB failure answers the designed defaults. */
export async function getSiteSettings(orgId: string): Promise<SiteContentSettings> {
  try {
    const row = await db.setting.findUnique({ where: { orgId_key: { orgId, key: SITE_CONTENT_SETTING_KEY } } });
    if (!row) return { ...DEFAULT_SITE_CONTENT };
    try {
      const v = JSON.parse(row.value);
      if (!v || typeof v !== 'object') return { ...DEFAULT_SITE_CONTENT };
      return {
        announcement: cleanSetting(v.announcement, LIMITS.announcement),
        heroTitle: cleanSetting(v.heroTitle, LIMITS.heroTitle),
        heroSubtitle: cleanSetting(v.heroSubtitle, LIMITS.heroSubtitle),
        openingHours: cleanSetting(v.openingHours, LIMITS.openingHours),
      };
    } catch {
      return { ...DEFAULT_SITE_CONTENT };
    }
  } catch {
    return { ...DEFAULT_SITE_CONTENT };
  }
}

export async function saveSiteSettings(orgId: string, content: SiteContentSettings): Promise<SiteContentSettings> {
  await db.setting.upsert({
    where: { orgId_key: { orgId, key: SITE_CONTENT_SETTING_KEY } },
    update: { value: JSON.stringify(content) },
    create: { orgId, key: SITE_CONTENT_SETTING_KEY, value: JSON.stringify(content) },
  });
  return content;
}

export function sanitizeSiteSettingsInput(input: unknown): SiteContentSettings {
  if (!input || typeof input !== 'object') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Please provide the website fields to save.');
  }
  const v = input as Record<string, unknown>;
  return {
    announcement: cleanSetting(v.announcement, LIMITS.announcement),
    heroTitle: cleanSetting(v.heroTitle, LIMITS.heroTitle),
    heroSubtitle: cleanSetting(v.heroSubtitle, LIMITS.heroSubtitle),
    openingHours: cleanSetting(v.openingHours, LIMITS.openingHours),
  };
}
