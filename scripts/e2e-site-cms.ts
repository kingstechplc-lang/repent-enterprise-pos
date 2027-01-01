// Repent Enterprise — Task 83 FUNCTIONAL VERIFICATION HARNESS (website CMS).
// Developed and Powered by KINGTECH PLC.
//
// Run: bun scripts/e2e-site-cms.ts   (needs /tmp/comms-e2e-ready — the
// embedded Postgres from scripts/e2e-comms-db.ts, schema + seed applied)
//
// Exercises the REAL service layer (src/lib/site/content.ts — the same module
// the API routes and the public pages call) against a disposable database:
//   T1  post create → slug auto-dedup on collision
//   T2  publish stamps publishedAt once; later edits keep it; unpublish hides
//   T3  partial PATCH (bare {status}) never requires the title
//   T4  listing: search / tag filter / pagination math / featured pin first
//   T5  related posts: same-tag before fresher-unrelated
//   T6  draft stays invisible to every public read
//   T7  pages: CRUD + reserved-slug refusal + nav listing + safe read
//   T8  FAQs + testimonials: order, active filtering
//   T9  settings round-trip + defaults fallback + non-object rejection
//   T10 contact inbox: validation, create, status transitions
//   T11 subscribe: subscribed → active → (opt-out) → resubscribed
//   T12 tags/reading-time helpers
//   T12b scheduled publishing (Task 84): SCHEDULED status, validation,
//        public time-gating on every read (incl. search + future-dated
//        PUBLISHED rows), publish-now semantics, re-schedule, and the
//        no-cron go-live (due SCHEDULED is live before any admin view;
//        listPosts converges the badge)
//   T13 SAFE reads with an unreachable database (child process, dead URL):
//        every public read answers empty/default — never throws
//   T14 SITE ASSETS (Task 85): slot-key vocabulary (hero/OG/category),
//        save→resolve→alt-edit→delete round-trips, cross-org + unknown-key
//        refusal, image-asset ownership check, and the SAFE public resolve
//        (dead database answers an empty override map)
//   T15 SYSTEM ROLE TEMPLATES (Task 85): ensureSystemRoles is idempotent and
//        additive — missing templates appear once with the default
//        permissions, existing roles (incl. Admin-trimmed ones) stay
//        untouched
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';

const DB_URL = readFileSync('/tmp/comms-e2e-ready', 'utf8').trim();
process.env.DATABASE_URL = DB_URL;
process.env.DIRECT_URL = DB_URL;

const PASS: string[] = [];
const FAIL: string[] = [];
function check(name: string, cond: boolean, detail?: string) {
  if (cond) { PASS.push(name); console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''}`); }
  else { FAIL.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function main() {
  // Import AFTER env is set (the module captures the db client lazily).
  const m = await import('../src/lib/site/content');
  const { db } = await import('../src/lib/db');
  const org = await db.organization.findFirst({ select: { id: true } });
  if (!org) { console.error('No org — did the seed run?'); process.exit(1); }
  const orgId = org.id;
  // Remove only rows a PREVIOUS harness run may have left behind — the seed's
  // demo content must survive so the seeded-state assertions hold.
  await db.sitePost.deleteMany({ where: { orgId, slug: { startsWith: 'harness-' } } });
  await db.sitePage.deleteMany({ where: { orgId, slug: 'delivery-policy' } });
  await db.siteFaq.deleteMany({ where: { orgId, question: 'Do you offer gift wrapping?' } });
  await db.siteTestimonial.deleteMany({ where: { orgId, name: 'Harness Customer' } });
  await db.siteMessage.deleteMany({ where: { orgId, name: 'Harness Visitor' } });
  await db.siteSubscriber.deleteMany({ where: { orgId, email: { contains: 'harness' } } });
  await db.setting.deleteMany({ where: { orgId, key: m.SITE_CONTENT_SETTING_KEY } });

  // ------------------------- T1 slug auto-dedup ------------------------------
  console.log('T1 — post creation + slug auto-dedup');
  const a = await m.createPost(orgId, {
    title: 'Harness Test Diaper Guide',
    body: 'Body of the first harness post.',
    excerpt: 'First harness post excerpt.',
    tags: 'Baby Care, harness, duplicates',
    authorName: 'Harness Runner',
    status: 'DRAFT',
  });
  check('created as DRAFT with slug from title', a.slug === 'harness-test-diaper-guide' && a.status === 'DRAFT', a.slug);
  const b = await m.createPost(orgId, { title: 'Harness Test Diaper Guide', body: 'Second body.', tags: 'Baby Care, HARNESS, duplicates' });
  check('same-title collision auto-deduped (-2)', b.slug === 'harness-test-diaper-guide-2', b.slug);
  check('tags normalized to lowercase list', b.tags === 'baby-care, harness, duplicates', b.tags);

  // ------------------------- T2 publish lifecycle -----------------------------
  console.log('T2 — publish stamps the date once, edits keep it');
  const published = await m.updatePost(orgId, a.id, { status: 'PUBLISHED' });
  check('publish set publishedAt', !!published.publishedAt, published.publishedAt ?? '');
  await new Promise((r) => setTimeout(r, 1100));
  const edited = await m.updatePost(orgId, a.id, { title: 'Harness Test Diaper Guide (edited)', body: 'Longer body of the first harness post with more words to count.' });
  check('edit kept the ORIGINAL publish date', edited.publishedAt === published.publishedAt);
  check('edit did not reset status', edited.status === 'PUBLISHED');
  const unpublished = await m.updatePost(orgId, a.id, { status: 'DRAFT' });
  check('unpublish back to DRAFT, date retained for re-publish', unpublished.status === 'DRAFT' && !!unpublished.publishedAt);
  const republished = await m.updatePost(orgId, a.id, { status: 'PUBLISHED' });
  check('re-publish keeps the original date (no reset)', republished.publishedAt === published.publishedAt);

  // ------------------------- T3 partial PATCH ---------------------------------
  console.log('T3 — bare {status} PATCH (the table quick-publish)');
  const partial = await m.updatePost(orgId, b.id, { status: 'PUBLISHED' });
  check('partial publish kept title + stamped date', partial.title === 'Harness Test Diaper Guide' && !!partial.publishedAt);
  const partial2 = await m.updatePost(orgId, b.id, { featured: true });
  check('bare {featured} toggle works', partial2.featured === true && partial2.title === 'Harness Test Diaper Guide');

  // ------------------------- T4 listing behaviours ----------------------------
  console.log('T4 — listing: featured pin, search, tag filter, pagination');
  const all = await m.listPublishedPosts(orgId, {});
  const seedPosts = all.items.filter((p) => p.slug.startsWith('harness') === false);
  check('seeded 4 published posts visible', seedPosts.length === 4, `${seedPosts.length}`);
  check('featured harness post pinned first', all.items[0]?.slug.startsWith('harness') === true, all.items[0]?.slug);
  const byTag = await m.listPublishedPosts(orgId, { tag: 'diapers' });
  check('tag filter finds the diaper guide', byTag.items.some((p) => p.slug === 'choosing-the-right-diaper-size-for-your-baby') && byTag.items.every((p) => p.tags.includes('diapers')));
  const bySearch = await m.listPublishedPosts(orgId, { q: 'expiry' });
  check('search across title/body/tags', bySearch.total === 1 && bySearch.items[0]?.slug === 'why-we-track-expiry-dates-on-every-batch');
  const page2 = await m.listPublishedPosts(orgId, { page: 2, perPage: 2 });
  check('pagination math (6 published, 2 per page → 3 pages, page 2 has 2)', page2.total === 6 && page2.totalPages === 3 && page2.items.length === 2 && page2.page === 2);

  // ------------------------- T5 related posts ---------------------------------
  console.log('T5 — related posts prefer shared tags');
  const guide = await m.getPublishedPostBySlug(orgId, 'choosing-the-right-diaper-size-for-your-baby');
  check('guide fetched by slug', !!guide && guide.readMinutes >= 1 && guide.tags.includes('baby-care'));
  if (guide) {
    const related = await m.listRelatedPosts(orgId, guide, 3);
    // The two harness posts share 'baby-care' (the seed's expiry article no
    // longer does — Task 85 rebalanced it to 'freshness, trust' so the blog
    // stops reading baby-first). Honest ordering: same-tag posts first, then
    // the FRESHEST unrelated published post fills the remaining slot.
    const sameTag = related.filter((r) => r.tags.includes('baby-care'));
    const fillers = related.filter((r) => !r.tags.includes('baby-care'));
    check(
      'related posts rank same-tag first, then the freshest unrelated fill',
      related.length === 3 &&
        sameTag.length === 2 &&
        related.slice(0, sameTag.length).every((r) => r.tags.includes('baby-care')) &&
        fillers.length === 1 &&
        fillers[0].slug === 'back-to-school-the-complete-shs-book-and-stationery-list' &&
        !related.some((r) => r.slug === 'why-we-track-expiry-dates-on-every-batch'),
      related.map((r) => r.slug).join(', ')
    );
    check('related never includes the post itself', related.every((r) => r.slug !== guide.slug));
  }

  // ------------------------- T6 drafts invisible ------------------------------
  console.log('T6 — drafts are invisible to every public read');
  const draft = await m.createPost(orgId, { title: 'Harness Invisible Draft', body: 'x', status: 'DRAFT' });
  check('draft invisible by slug', (await m.getPublishedPostBySlug(orgId, draft.slug)) === null);
  check('draft absent from public listing', (await m.listPublishedPosts(orgId, {})).items.every((p) => p.slug !== draft.slug));
  check('draft absent from recent posts', (await m.listRecentPosts(orgId, 6)).every((p) => p.slug !== draft.slug));

  // ------------------------- T7 pages ------------------------------------------
  console.log('T7 — pages: CRUD, reserved slugs, navigation');
  const page = await m.createPage(orgId, {
    title: 'Harness Delivery Policy', slug: 'delivery-policy',
    navLabel: 'Delivery', showInNav: true, sortOrder: 20,
    body: '## How we deliver\n\nWe deliver nationwide.', status: 'PUBLISHED',
  });
  check('page created + slug honoured', page.slug === 'delivery-policy' && page.status === 'PUBLISHED');
  let reservedCaught = false;
  try { await m.createPage(orgId, { title: 'Blog-ish', slug: 'blog' }); } catch { reservedCaught = true; }
  check('reserved slug (blog) refused', reservedCaught);
  const navPages = await m.listNavPages(orgId);
  check('nav lists only published+showInNav pages in order', navPages.length === 2 && navPages[0].slug === 'about' && navPages[1].slug === 'delivery-policy', JSON.stringify(navPages.map((n) => n.slug)));
  const fetched = await m.getPublishedPageBySlug(orgId, 'delivery-policy');
  check('page readable by slug (published)', !!fetched && fetched.body.includes('nationwide'));
  await m.updatePage(orgId, page.id, { status: 'DRAFT' });
  check('draft page invisible by slug', (await m.getPublishedPageBySlug(orgId, 'delivery-policy')) === null);
  check('draft page dropped out of nav', (await m.listNavPages(orgId)).every((n) => n.slug !== 'delivery-policy'));

  // ------------------------- T8 FAQs / testimonials ---------------------------
  console.log('T8 — FAQs & testimonials curation');
  const faq = await m.createFaq(orgId, { question: 'Do you offer gift wrapping?', answer: 'Yes — free wrapping for baby-shower gifts.', sortOrder: 6 });
  check('FAQ created active by default', faq.isActive === true);
  await m.updateFaq(orgId, faq.id, { isActive: false });
  const activeFaqs = await m.listFaqs(orgId, true);
  check('deactivated FAQ drops out of the active set', activeFaqs.length === 6 && !activeFaqs.some((f) => f.id === faq.id));
  const tst = await m.createTestimonial(orgId, { name: 'Harness Customer', area: 'Madina', quote: 'Fast and honest service.', rating: 9, sortOrder: 5 });
  check('rating clamped to 5', tst.rating === 5, String(tst.rating));
  const actives = await m.listTestimonials(orgId, true);
  check('testimonial joined the active set (ordered after the seed rows)', actives.length === 4 && actives[3].name === 'Harness Customer');

  // ------------------------- T9 settings ---------------------------------------
  console.log('T9 — presentation settings round-trip + fallbacks');
  const before = await m.getSiteSettings(orgId);
  check('default settings before save', before.announcement === null && before.heroTitle === null);
  const saved = await m.saveSiteSettings(orgId, {
    announcement: 'Harness: same-day delivery in Accra!',
    heroTitle: 'Honest prices for Ghanaian families',
    heroSubtitle: null,
    openingHours: 'Mon–Sat 8am–7pm',
  });
  const after = await m.getSiteSettings(orgId);
  check('settings persisted + null field kept null', after.announcement === saved.announcement && after.heroTitle === saved.heroTitle && after.heroSubtitle === null && after.openingHours === 'Mon–Sat 8am–7pm');
  let sanitizeCaught = false;
  try { m.sanitizeSiteSettingsInput('not-an-object'); } catch { sanitizeCaught = true; }
  check('non-object settings rejected', sanitizeCaught);
  const cleaned = m.sanitizeSiteSettingsInput({ announcement: '   ', heroTitle: '  Trimmed  headline  ' });
  check('blank fields normalize to null, whitespace collapsed', cleaned.announcement === null && cleaned.heroTitle === 'Trimmed headline');

  // ------------------------- T10 contact inbox ---------------------------------
  console.log('T10 — contact-form inbox');
  let tooShortCaught = false;
  try { await m.createSiteMessage(orgId, { name: 'X', message: 'short' }); } catch { tooShortCaught = true; }
  check('too-short message refused', tooShortCaught);
  let badEmailCaught = false;
  try { await m.createSiteMessage(orgId, { name: 'X', email: 'not-an-email', message: 'A sufficiently long message body.' }); } catch { badEmailCaught = true; }
  check('invalid email refused', badEmailCaught);
  const msg = await m.createSiteMessage(orgId, {
    name: 'Harness Visitor', email: 'visitor@harness.example', phone: '0240000000',
    subject: 'Harness inquiry', message: 'Hello, this is a harness-generated inquiry about bulk diapers.',
  });
  check('message lands NEW', msg.status === 'NEW');
  const inbox = await m.listMessages(orgId, 'NEW');
  check('new filter shows the message (seed creche message too)', inbox.length === 2, String(inbox.length));
  const read = await m.updateMessageStatus(orgId, msg.id, 'READ');
  check('status transition NEW → READ', read.status === 'READ');
  const archived = await m.updateMessageStatus(orgId, msg.id, 'ARCHIVED');
  check('status transition READ → ARCHIVED', archived.status === 'ARCHIVED');
  let badStatusCaught = false;
  try { await m.updateMessageStatus(orgId, msg.id, 'DELETED'); } catch { badStatusCaught = true; }
  check('invalid status refused', badStatusCaught);

  // ------------------------- T11 subscribers -----------------------------------
  console.log('T11 — newsletter subscribe lifecycle');
  const email = 'harness.subscriber@example.com';
  const s1 = await m.subscribeSiteEmail(orgId, email, 'Harness Sub');
  check('first subscribe → subscribed', s1.outcome === 'subscribed');
  const s2 = await m.subscribeSiteEmail(orgId, email);
  check('repeat subscribe → active (never a duplicate row)', s2.outcome === 'active');
  const dupRows = await db.siteSubscriber.findMany({ where: { orgId, email } });
  check('exactly one row for the address', dupRows.length === 1);
  await db.siteSubscriber.update({ where: { id: dupRows[0].id }, data: { unsubscribedAt: new Date() } });
  const s3 = await m.subscribeSiteEmail(orgId, email);
  check('re-subscribe after opt-out re-arms the row', s3.outcome === 'resubscribed' && (await db.siteSubscriber.findUnique({ where: { id: dupRows[0].id } }))?.unsubscribedAt === null);
  const lower = await m.subscribeSiteEmail(orgId, '  Harness.Case@Example.COM ');
  check('first subscribe of the mixed-case address lands as subscribed', lower.outcome === 'subscribed');
  const lowerAgain = await m.subscribeSiteEmail(orgId, 'harness.case@example.com');
  check('address normalised to lowercase+trim (dedups to the same row)', lowerAgain.outcome === 'active' && (await db.siteSubscriber.findMany({ where: { orgId, email: 'harness.case@example.com' } })).length === 1);
  let invalidCaught = false;
  try { await m.subscribeSiteEmail(orgId, 'nope@'); } catch { invalidCaught = true; }
  check('invalid email refused', invalidCaught);

  // ------------------------- T12 helpers ---------------------------------------
  console.log('T12 — tag & reading-time helpers');
  check('parseTags dedupes/bounds', JSON.stringify(m.parseTags('Baby, baby , TAG')) === JSON.stringify(['baby', 'tag']));
  check('readingMinutes honest (200 words ≈ 1 min)', m.readingMinutes('word '.repeat(200)) === 1 && m.readingMinutes('word '.repeat(500)) === 3);
  check('readingMinutes empty body is 0', m.readingMinutes('') === 0);

  // --------------------- T12b scheduled publishing (Task 84) -------------
  console.log('T12b - scheduled publishing: validation, gating, publish-now, no-cron go-live');
  let needsDateCaught = false;
  try { await m.createPost(orgId, { title: 'Harness Scheduled No Date', body: 'x', status: 'SCHEDULED' }); } catch { needsDateCaught = true; }
  check('SCHEDULED without a go-live date refused', needsDateCaught);
  let pastCaught = false;
  try { await m.createPost(orgId, { title: 'Harness Scheduled Past', body: 'x', status: 'SCHEDULED', publishedAt: new Date(Date.now() - 3600_000).toISOString() }); } catch { pastCaught = true; }
  check('SCHEDULED with a past time refused', pastCaught);
  let futurePublishCaught = false;
  try { await m.createPost(orgId, { title: 'Harness Future Published', body: 'x', status: 'PUBLISHED', publishedAt: new Date(Date.now() + 86_400_000).toISOString() }); } catch { futurePublishCaught = true; }
  check('PUBLISHED with a future date refused (that is what SCHEDULED is for)', futurePublishCaught);

  const goLive = new Date(Date.now() + 86_400_000); // tomorrow
  const sched = await m.createPost(orgId, {
    title: 'Harness Scheduled Launch', body: 'The scheduled post body with several words.',
    status: 'SCHEDULED', publishedAt: goLive.toISOString(), tags: 'harness, scheduled',
  });
  check('scheduled post stored SCHEDULED with the future moment', sched.status === 'SCHEDULED' && sched.publishedAt === goLive.toISOString(), `${sched.status} @ ${sched.publishedAt}`);
  check('scheduled post invisible by slug', (await m.getPublishedPostBySlug(orgId, sched.slug)) === null);
  check('scheduled post absent from the listing', (await m.listPublishedPosts(orgId, {})).items.every((p) => p.slug !== sched.slug));
  check('scheduled post absent from recent posts', (await m.listRecentPosts(orgId, 6)).every((p) => p.slug !== sched.slug));
  check("scheduled tag absent from the tag chips", (await m.listPostTags(orgId)).every((t) => t !== 'scheduled'));

  // Belt and braces: even a PUBLISHED row with a future date stays hidden
  const futureDated = await m.createPost(orgId, { title: 'Harness Future Dated Live', body: 'y', status: 'DRAFT' });
  await db.sitePost.update({ where: { id: futureDated.id }, data: { status: 'PUBLISHED', publishedAt: new Date(Date.now() + 3 * 86_400_000) } });
  check(
    'future-dated PUBLISHED row invisible on every read (the gate is time, not just status)',
    (await m.getPublishedPostBySlug(orgId, futureDated.slug)) === null &&
      (await m.listPublishedPosts(orgId, {})).items.every((p) => p.slug !== futureDated.slug)
  );
  check('future-dated row does not leak through search', (await m.listPublishedPosts(orgId, { q: 'future dated live' })).items.every((p) => p.slug !== futureDated.slug));

  // Publish-now on a scheduled post stamps NOW — the future time is never kept.
  const t0 = Date.now();
  const nowLive = await m.updatePost(orgId, sched.id, { status: 'PUBLISHED' });
  check('publish-now flips SCHEDULED to PUBLISHED', nowLive.status === 'PUBLISHED');
  const stamped = new Date(nowLive.publishedAt ?? '').getTime();
  check('publish-now stamps the current moment (future time never kept)', Math.abs(stamped - t0) < 10_000 && stamped < goLive.getTime(), new Date(stamped).toISOString());
  check('publish-now post visible by slug', (await m.getPublishedPostBySlug(orgId, sched.slug)) !== null);

  // Re-schedule: back to draft, schedule for a new moment, publish again —
  // the stale future date must never survive the publish.
  const backToDraft = await m.updatePost(orgId, sched.id, { status: 'DRAFT' });
  check('unschedule to DRAFT keeps the date', backToDraft.status === 'DRAFT' && !!backToDraft.publishedAt);
  const goLive2 = new Date(Date.now() + 2 * 86_400_000);
  const resched = await m.updatePost(orgId, sched.id, { status: 'SCHEDULED', publishedAt: goLive2.toISOString() });
  check('re-schedule stores the new moment', resched.status === 'SCHEDULED' && resched.publishedAt === goLive2.toISOString());
  check('re-scheduled post hidden again', (await m.getPublishedPostBySlug(orgId, sched.slug)) === null);
  const relive = await m.updatePost(orgId, sched.id, { status: 'PUBLISHED' });
  check('publish after unschedule stamps now (stale future date dropped)', Math.abs(new Date(relive.publishedAt ?? '').getTime() - Date.now()) < 10_000);

  // The no-cron promise: a SCHEDULED row whose time has passed is LIVE on
  // the public reads before any admin view; listPosts then converges the badge.
  const auto = await m.createPost(orgId, { title: 'Harness Auto Publish', body: 'z', status: 'SCHEDULED', publishedAt: new Date(Date.now() + 86_400_000).toISOString() });
  await db.sitePost.update({ where: { id: auto.id }, data: { publishedAt: new Date(Date.now() - 1000) } });
  check('due SCHEDULED post is live by slug (no cron, no admin view)', (await m.getPublishedPostBySlug(orgId, auto.slug)) !== null);
  check('due SCHEDULED post is in the public listing', (await m.listPublishedPosts(orgId, {})).items.some((p) => p.slug === auto.slug));
  await m.listPosts(orgId, {});
  check('admin list read converges the badge to PUBLISHED', (await db.sitePost.findUnique({ where: { id: auto.id } }))?.status === 'PUBLISHED');
  check('due post still visible after the flip', (await m.getPublishedPostBySlug(orgId, auto.slug)) !== null);

  // ------------------------- T13 safe reads on a dead DB ------------------------
  console.log('T13 — SAFE reads with an unreachable database (child process)');
  const DEAD = 'postgres://repent:repent@127.0.0.1:5999/repent';
  const childScript = `
    process.env.DATABASE_URL = '${DEAD}';
    process.env.DIRECT_URL = '${DEAD}';
    const { PrismaClient } = require('@prisma/client');
    (async () => {
      try {
        const m = await import('./src/lib/site/content');
        const orgId = 'any';
        const out = {
          posts: (await m.listRecentPosts(orgId, 3)).length,
          post: await m.getPublishedPostBySlug(orgId, 'x'),
          related: (await m.listRelatedPosts(orgId, { tags: [] } as any, 3)).length,
          tags: (await m.listPostTags(orgId)).length,
          page: await m.getPublishedPageBySlug(orgId, 'x'),
          nav: (await m.listNavPages(orgId)).length,
          faqs: (await m.listActiveFaqsSafe(orgId)).length,
          tsts: (await m.listActiveTestimonialsSafe(orgId)).length,
          settings: (await m.getSiteSettings(orgId)).heroTitle,
        };
        console.log('SAFE::' + JSON.stringify(out));
      } catch (e) {
        console.log('THREW::' + e.message);
      }
    })();
  `;
  let childOut = '';
  try {
    childOut = execFileSync('bun', ['-e', childScript], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] }).toString();
  } catch (e: any) {
    childOut = (e.stdout ?? '').toString() || ('THREW::' + e.message);
  }
  // Prisma's connection error logs land on stdout too — locate OUR marker.
  const safeIdx = childOut.indexOf('SAFE::');
  const threwIdx = childOut.indexOf('THREW::');
  if (safeIdx >= 0) {
    const r = JSON.parse(childOut.slice(safeIdx + 6).trim());
    check(
      'every public read answers empty/default (never throws)',
      r.posts === 0 && r.post === null && r.related === 0 && r.tags === 0 && r.page === null && r.nav === 0 && r.faqs === 0 && r.tsts === 0 && r.settings === null,
      JSON.stringify(r)
    );
  } else {
    check('every public read answers empty/default (never throws)', false, (threwIdx >= 0 ? childOut.slice(threwIdx, threwIdx + 160) : childOut.slice(0, 160)));
  }


  // ------------------------- T14 site assets (Task 85) ------------------------
  console.log('T14 — website imagery slots (save / resolve / alt / reset / guards)');
  {
    const a = await import('../src/lib/site/assets');
    const img = await import('../src/lib/site/imagery');
    // Clean slots a previous run may have left.
    for (const key of ['home.hero', 'social.og']) await a.deleteSiteAsset(orgId, key).catch(() => {});
    const cats = await db.category.findMany({ where: { orgId, isActive: true }, select: { id: true, name: true }, take: 3 });
    for (const c of cats) await a.deleteSiteAsset(orgId, `category.${c.id}`).catch(() => {});

    // The public resolve starts empty → callers keep the designed defaults.
    check('empty resolve answers an empty map', (await a.resolveSiteAssetsSafe(orgId)).size === 0);

    // A seed-backed ImageAsset the save path requires (the API route creates
    // it through storeImage; the service validates ownership).
    const asset = await db.imageAsset.create({
      data: { orgId, provider: 'DATABASE', key: 'harness-site-hero', filename: 'hero.png', mime: 'image/png', size: 1000, data: 'aGFO', url: '/api/images/harness-site-hero' },
    });

    // Unknown key shapes are refused before any write.
    let refused = false;
    try { await a.saveSiteAsset(orgId, 'sidebar.banner', { url: '/x.png', assetId: asset.id, alt: '', updatedBy: 'harness' }); } catch { refused = true; }
    check('malformed slot key refused', refused);
    refused = false;
    try { await a.saveSiteAsset(orgId, 'category.does-not-exist', { url: '/x.png', assetId: asset.id, alt: '', updatedBy: 'harness' }); } catch { refused = true; }
    check('unknown category slot refused', refused);

    // Save → resolve → alt → delete round-trip on the hero slot.
    const saved = await a.saveSiteAsset(orgId, 'home.hero', {
      url: '/api/images/harness-site-hero', assetId: asset.id, alt: 'Harness hero alt', updatedBy: 'harness',
    });
    check('hero slot saved with alt + updatedBy', saved.key === 'home.hero' && saved.alt === 'Harness hero alt' && saved.updatedBy === 'harness');
    let resolved = await a.resolveSiteAssetsSafe(orgId);
    check('hero override resolves publicly', resolved.get('home.hero')?.url === '/api/images/harness-site-hero');
    const altEdited = await a.updateSiteAssetAlt(orgId, 'home.hero', '  Rewritten alt  ');
    check('alt edit trims + persists', altEdited.alt === 'Rewritten alt');
    let altRefused = false;
    try { await a.updateSiteAssetAlt(orgId, 'social.og', 'no image yet'); } catch { altRefused = true; }
    check('alt edit on an EMPTY slot refused (default owns its alt)', altRefused);
    // Cross-org image pinning is refused: the asset belongs to another org.
    const other = await db.organization.create({ data: { name: 'Harness Other Org' } });
    const otherAsset = await db.imageAsset.create({
      data: { orgId: other.id, provider: 'DATABASE', key: 'other-org-img', filename: 'o.png', mime: 'image/png', size: 10, data: 'aGFO', url: '/api/images/other-org-img' },
    });
    let crossRefused = false;
    try { await a.saveSiteAsset(orgId, 'home.hero', { url: '/api/images/other-org-img', assetId: otherAsset.id, alt: '', updatedBy: 'harness' }); } catch { crossRefused = true; }
    check('cross-org image cannot be pinned', crossRefused);
    await db.organization.delete({ where: { id: other.id } }).catch(() => {});

    // Category slots: real active categories resolve per-card.
    if (cats.length > 0) {
      await a.saveSiteAsset(orgId, `category.${cats[0].id}`, {
        url: '/api/images/harness-cat', assetId: asset.id, alt: 'Custom department photo', updatedBy: 'harness',
      });
      resolved = await a.resolveSiteAssetsSafe(orgId);
      check('category slot resolves by id', resolved.get(`category.${cats[0].id}`)?.alt === 'Custom department photo');
      // The keyword families: a Books department and a Provisions department
      // must never share a picture or a blurb family.
      const booksImg = img.defaultImageForCategory('Books & Stationery', 0);
      const booksBlurb = img.defaultBlurbForCategory('Books & Stationery', 0);
      const provBlurb = img.defaultBlurbForCategory('Provisions & Groceries', 1);
      check('books department matches the books family', booksImg === img.SITE_CATEGORY_IMAGES.books && /Textbooks|exercise books/i.test(booksBlurb), booksImg);
      check('provisions blurb differs from books', provBlurb !== booksBlurb);
    } else {
      check('category slot resolves by id', false, 'no active categories in seed');
    }

    // Reset: delete the overrides, resolve is empty again (defaults win).
    await a.deleteSiteAsset(orgId, 'home.hero');
    await a.deleteSiteAsset(orgId, `category.${cats[0].id}`);
    check('reset returns the slot to the designed default', (await a.resolveSiteAssetsSafe(orgId)).size === 0);

    // The public resolve is SAFE on an unreachable database.
    const childAssets = `
      process.env.DATABASE_URL = 'postgres://127.0.0.1:9/nowhere';
      process.env.DIRECT_URL = process.env.DATABASE_URL;
      (async () => {
        const a = await import('./src/lib/site/assets');
        try { console.log('SAFEASSET::' + (await a.resolveSiteAssetsSafe('org')).size); }
        catch (e) { console.log('THREWASSET::' + e.message); }
      })();
    `;
    let childAssetsOut = '';
    try { childAssetsOut = execFileSync('bun', ['-e', childAssets], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] }).toString(); } catch (e: any) { childAssetsOut = (e.stdout ?? '').toString(); }
    const safeAssetIdx = childAssetsOut.indexOf('SAFEASSET::');
    check('asset resolve is SAFE on a dead database (empty map, no throw)', safeAssetIdx >= 0 && childAssetsOut.slice(safeAssetIdx + 'SAFEASSET::'.length).trim().startsWith('0'), childAssetsOut.slice(0, 120));
  }

  // ------------------------- T15 system role templates (Task 85) --------------
  console.log('T15 — delegation roles (ensureSystemRoles idempotent + additive)');
  {
    const { ensureSystemRoles } = await import('../src/lib/roles');
    const { ROLE_DEFAULTS } = await import('../src/lib/permissions');
    // Simulate an org set up BEFORE Task 85: the two delegation templates do
    // not exist (the seed created them here, so drop them for the scenario).
    // Deleting a role nulls its users' roleId (SetNull) — remember who held
    // each template and re-link them afterwards so the scenario leaves the
    // seeded demo staff exactly as it found them.
    const heldBy: { name: string; userIds: string[] }[] = [];
    for (const name of ['WEBSITE_MANAGER', 'ONLINE_SHOP_MANAGER']) {
      const existing = await db.role.findUnique({ where: { name } });
      if (existing) {
        const holders = await db.user.findMany({ where: { roleId: existing.id }, select: { id: true } });
        heldBy.push({ name, userIds: holders.map((u) => u.id) });
        await db.role.delete({ where: { id: existing.id } });
      }
    }
    const first = await ensureSystemRoles();
    check('missing templates created exactly once', first.created.sort().join() === 'ONLINE_SHOP_MANAGER,WEBSITE_MANAGER'.split(',').sort().join(), first.created.join(','));
    const wm = await db.role.findUnique({ where: { name: 'WEBSITE_MANAGER' }, include: { permissions: true } });
    const osm = await db.role.findUnique({ where: { name: 'ONLINE_SHOP_MANAGER' }, include: { permissions: true } });
    check('WEBSITE_MANAGER grants the content desk', !!wm && wm.isSystem && wm.orgId === null &&
      wm.permissions.some((p) => p.permission === 'content.manage') && wm.permissions.length === ROLE_DEFAULTS.WEBSITE_MANAGER.permissions.length, `${wm?.permissions.length}`);
    check('ONLINE_SHOP_MANAGER grants catalogue + orders', !!osm &&
      osm.permissions.some((p) => p.permission === 'ecommerce.catalog.manage') &&
      osm.permissions.some((p) => p.permission === 'ecommerce.orders.manage') &&
      osm.permissions.length === ROLE_DEFAULTS.ONLINE_SHOP_MANAGER.permissions.length, `${osm?.permissions.length}`);
    const second = await ensureSystemRoles();
    check('second run is a no-op (idempotent)', second.created.length === 0);
    // Additive: an Admin-trimmed template is never re-expanded.
    if (wm) {
      await db.rolePermission.deleteMany({ where: { roleId: wm.id, permission: 'content.manage' } });
      await ensureSystemRoles();
      const trimmed = await db.role.findUnique({ where: { name: 'WEBSITE_MANAGER' }, include: { permissions: true } });
      check('Admin-trimmed template stays trimmed', !!trimmed && !trimmed.permissions.some((p) => p.permission === 'content.manage'));
      // restore for the browser E2E
      await db.rolePermission.create({ data: { roleId: wm.id, permission: 'content.manage' } });
    }
    // Re-link the demo staff the scenario detached (their roleId went NULL
    // when the template rows were dropped).
    for (const h of heldBy) {
      const role = await db.role.findUnique({ where: { name: h.name } });
      if (role && h.userIds.length > 0) {
        await db.user.updateMany({ where: { id: { in: h.userIds } }, data: { roleId: role.id } });
      }
    }
    const relinked = await db.user.count({ where: { role: { name: { in: ['WEBSITE_MANAGER', 'ONLINE_SHOP_MANAGER'] } } } });
    check('demo staff re-linked to their template roles', relinked >= 2, `${relinked}`);
  }

  // ------------------------- summary --------------------------------------------
  console.log('');
  console.log(`RESULT: ${PASS.length}/${PASS.length + FAIL.length} checks passed`);
  if (FAIL.length > 0) {
    console.log('FAILED: ' + FAIL.join(' | '));
    process.exit(1);
  }
  await db.$disconnect();
}

main().catch((e) => { console.error('HARNESS CRASH:', e); process.exit(1); });
