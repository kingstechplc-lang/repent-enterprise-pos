// Repent Enterprise — STAGE 9 go-live readiness: the owner's LIVE launch
// checklist. One admin-gated read that answers "what is left before this is a
// fully-armed production deployment?" with honest statuses only — env checks
// report SET / UNSET (never the values; the Paystack mode is safe to name:
// test vs live is a key prefix, not a secret), DB checks read the same rows
// the product reads. Nothing pretends to be configured when it is not.
// Developed and Powered by KINGSTECH PLC.
import { route } from '@/lib/api';
import { db } from '@/lib/db';
import { getShopConfig } from '@/lib/ecommerce/catalog';
import { getNotifyConfig } from '@/lib/notifications';

export type ReadinessStatus = 'READY' | 'ACTION' | 'INFO';

export type ReadinessCheck = {
  id: string;
  title: string;
  /** what having this ready arms for the business */
  arms: string;
  status: ReadinessStatus;
  /** the honest current state, one line, live numbers where they exist */
  detail: string;
  /** exact owner steps to get ready (absent for INFO rows) */
  how: string[];
  /** in-app lever, when one exists (SPA view key or a path) */
  openView?: string;
};

export type ReadinessGroup = {
  id: string;
  title: string;
  blurb: string;
  checks: ReadinessCheck[];
};

const PLACEHOLDER_WA_NUMBERS = new Set(['233544209390', '233201234567']); // Task 61 E2E test lines the worklog carries for the owner to replace

function envSet(name: string): boolean {
  const v = process.env[name];
  return !!v && v.trim() !== '';
}

export const GET = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;

  // ---- parallel reads: DB state + the same configs the product reads ----
  const [
    shopConfig,
    notify,
    org,
    activeMethodRows,
    publishedProducts,
    publishedCategories,
    publishedBundles,
    activeBranches,
    adminCount,
    waContacts,
  ] = await Promise.all([
    getShopConfig(orgId),
    getNotifyConfig(orgId),
    db.organization.findFirst({ where: { id: orgId }, select: { phone: true, address: true, email: true } }),
    db.paymentMethod.findMany({ where: { orgId, isActive: true }, orderBy: { sortOrder: 'asc' }, select: { name: true } }),
    db.ecommerceProductSettings.count({ where: { orgId, published: true, product: { isActive: true } } }),
    db.ecommerceCategorySettings.count({ where: { orgId, published: true, slug: { not: null }, category: { isActive: true } } }),
    db.bundle.count({ where: { orgId, published: true, isActive: true, slug: { not: null } } }),
    db.branch.count({ where: { orgId, isActive: true } }),
    db.user.count({ where: { orgId, isActive: true, isSuperAdmin: true } }),
    db.shopSupportContact.findMany({ where: { orgId, isActive: true }, orderBy: { sortOrder: 'asc' }, select: { label: true, phone: true } }),
  ]);

  const shopHostSet = envSet('SHOP_HOST');
  const seoArmed = shopHostSet && shopConfig.enabled;

  // ---- Money & payments ----
  const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim() ?? '';
  const paystackPublic = envSet('NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY');
  const paystackLive = paystackSecret.startsWith('sk_live_');
  const paystackTest = paystackSecret.startsWith('sk_test_');
  let paystack: ReadinessCheck;
  if (paystackLive && paystackPublic) {
    paystack = {
      id: 'paystack',
      title: 'Paystack live keys',
      arms: 'Real online card & mobile-money payment at checkout.',
      status: 'READY',
      detail: 'Live keys detected — online checkout can take real money.',
      how: ['Optional hardening: point Paystack\u2019s webhook at https://your-shop-host/api/payments/paystack/webhook and set PAYSTACK_WEBHOOK_SECRET.'],
    };
  } else if (paystackTest || (paystackSecret !== '' && !paystackPublic)) {
    paystack = {
      id: 'paystack',
      title: 'Paystack live keys',
      arms: 'Real online card & mobile-money payment at checkout.',
      status: 'ACTION',
      detail:
        paystackTest
          ? 'TEST keys are set — checkout runs in Paystack\u2019s sandbox; no real money moves.'
          : 'One key is set, the other is missing (PAYSTACK_SECRET_KEY + NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY go together).',
      how: [
        'Paystack dashboard → Settings → API Keys & Webhooks — live keys require your business to be activated on Paystack.',
        'Copy the LIVE secret key (sk_live_\u2026) and public key.',
        'Vercel project → Settings → Environment Variables → set PAYSTACK_SECRET_KEY and NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY.',
        'Redeploy (Vercel → Deployments → Redeploy) so the new keys load.',
      ],
      openView: 'gateway-payments',
    };
  } else {
    paystack = {
      id: 'paystack',
      title: 'Paystack live keys',
      arms: 'Real online card & mobile-money payment at checkout.',
      status: 'ACTION',
      detail: 'Not configured — the online shop still takes cash-on-collection and cash-on-delivery orders; card/MoMo checkout is off.',
      how: [
        'Paystack dashboard → Settings → API Keys & Webhooks (activate your business first).',
        'Copy the LIVE secret key (sk_live_\u2026) and public key.',
        'Vercel project → Settings → Environment Variables → set PAYSTACK_SECRET_KEY and NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY.',
        'Redeploy so the new keys load.',
      ],
      openView: 'gateway-payments',
    };
  }

  const posMethods: ReadinessCheck =
    activeMethodRows.length > 0
      ? {
          id: 'pos-methods',
          title: 'Till payment methods',
          arms: 'Cash-up, split payments and honest drawer accounting at the shops.',
          status: 'READY',
          detail: `${activeMethodRows.length} active method${activeMethodRows.length === 1 ? '' : 's'} at the till: ${activeMethodRows.map((m) => m.name).join(', ')} (purchase credit is built-in and always admin-approved).`,
          how: [],
        }
      : {
          id: 'pos-methods',
          title: 'Till payment methods',
          arms: 'Cash-up, split payments and honest drawer accounting at the shops.',
          status: 'ACTION',
          detail: 'No active payment methods configured — the till cannot take payments.',
          how: ['Settings → Payment methods → add CASH (and card/MoMo/bank as you use them).'],
          openView: 'settings',
        };

  // ---- Messaging & notifications ----
  const smsOk = envSet('SMS_API_KEY') && envSet('SMS_SENDER_ID');
  const sms: ReadinessCheck = {
    id: 'sms',
    title: 'SMS gateway keys',
    arms: 'Customer order SMS (placed/confirmed/ready/cancelled), admin SMS notifications and the SMS side of the daily digest.',
    status: smsOk ? 'READY' : 'ACTION',
    detail: smsOk
      ? 'Configured — customer and admin SMS will send.'
      : 'Not configured — every SMS row honestly records NOT_CONFIGURED; in-app notifications still work.',
    how: [
      'Get your SMS provider API key and sender ID (the name messages come from).',
      'Vercel project → Settings → Environment Variables → set SMS_API_KEY and SMS_SENDER_ID.',
      'Optional: SMS_API_URL if your provider uses a custom endpoint.',
      'Redeploy, then test from Notifications → Preferences.',
    ],
    openView: 'notifications',
  };

  const smtpOk = envSet('SMTP_HOST') && envSet('SMTP_PORT') && envSet('SMTP_USER') && envSet('SMTP_PASS');
  const smtp: ReadinessCheck = {
    id: 'smtp',
    title: 'Email (SMTP)',
    arms: 'The email channel for notifications and the email side of the daily digest.',
    status: smtpOk ? 'READY' : 'ACTION',
    detail: smtpOk
      ? 'Configured — email notifications will send.'
      : 'Not configured — email rows honestly record NOT_CONFIGURED; in-app still works.',
    how: [
      'Use any SMTP provider (your email host, Zoho, Google Workspace, Brevo\u2026) — note the host, port, username and password.',
      'Vercel project → Settings → Environment Variables → set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS (optional SMTP_FROM, SMTP_SECURE=true for port 465).',
      'Redeploy, then test from Notifications → Preferences.',
    ],
    openView: 'notifications',
  };

  const cronOk = envSet('CRON_SECRET');
  const cron: ReadinessCheck = {
    id: 'cron-secret',
    title: 'End-of-day digest sweep (CRON_SECRET)',
    arms: 'Guarantees the daily sales digest goes out even on a day nobody signed in (23:58 Ghana sweep).',
    status: cronOk ? 'READY' : 'ACTION',
    detail: cronOk
      ? 'Armed — the nightly sweep can authenticate and catch missed days.'
      : 'Not set — the digest still fires punctually while any staff is signed in (the bell\u2019s heartbeat); only a fully-signed-out day would be missed.',
    how: [
      'Make up a long random secret (e.g. 32+ characters).',
      'Vercel project → Settings → Environment Variables → set CRON_SECRET.',
      'Redeploy. The sweep calls /api/cron/digests nightly and checks the secret.',
    ],
    openView: 'notifications',
  };

  const digestCh: string[] = [];
  if (notify.digest.sms) digestCh.push('SMS');
  if (notify.digest.email) digestCh.push('email');
  const digest: ReadinessCheck = {
    id: 'digest',
    title: 'Daily sales digest',
    arms: `Your day\u2019s numbers in your hand at the time you chose${digestCh.length ? ` (currently ${digestCh.join(' + ')})` : ''}.`,
    status: 'INFO',
    detail: notify.digest.enabled
      ? `ON — ${notify.digest.time} Ghana time${digestCh.length ? ` via ${digestCh.join(' + ')}` : ' (in-app row only — switch on SMS/email in Preferences once those keys are set)'}.`
      : 'OFF — your lever in Notifications → Preferences (when on, the in-app summary row is always recorded).',
    how: [],
    openView: 'notifications',
  };

  // ---- Domain & search (Task 87: the domain is SECURED — these checks now
  // walk the owner through CONNECTING it: registrar DNS → Vercel → env →
  // redeploy. repententerprise.com is the business's real domain — the runbook
  // names it so the steps are copy-pasteable) ----
  const siteHostSet = envSet('SITE_HOST');
  const siteHost: ReadinessCheck = {
    id: 'site-host',
    title: 'Your website domain (SITE_HOST)',
    arms: 'The public website, blog and newsletter at their own clean https:// address — search-engine indexing, sitemap, share cards and branded unsubscribe links all follow it.',
    status: siteHostSet ? 'READY' : 'ACTION',
    detail: siteHostSet
      ? 'Domain set — the website serves at its own address with clean /blog and /pages URLs, and SEO indexing is armed.'
      : 'Not set — the website works today at /site on the app\u2019s address; search engines are honestly kept out (noindex) until the domain is connected.',
    how: [
      'You already own the domain (repententerprise.com). Vercel project \u2192 Settings \u2192 Domains \u2192 Add \u2192 repententerprise.com — also add www.repententerprise.com and choose a redirect between them (Vercel offers it during setup).',
      'At your registrar, set the DNS records Vercel shows: A record @ \u2192 76.76.21.21, and CNAME www \u2192 cname.vercel-dns.com. The https certificate is issued automatically once DNS verifies.',
      'Vercel project \u2192 Settings \u2192 Environment Variables \u2192 set SITE_HOST to repententerprise.com (bare host — no https://, no trailing slash). Production + Preview.',
      'Redeploy — the website then answers at https://repententerprise.com/ with clean URLs, and robots.txt/sitemap open up. (A www visitor is served the same website automatically.)',
    ],
  };

  const shopHost: ReadinessCheck = {
    id: 'shop-host',
    title: 'Your own shop domain (SHOP_HOST)',
    arms: 'A clean https://shop.repententerprise.com storefront address, search-engine indexing + sitemap, and pretty share links.',
    status: shopHostSet ? 'READY' : 'ACTION',
    detail: shopHostSet
      ? `Domain set — the shop serves on its own host${seoArmed ? ' and SEO indexing is armed' : ''}.`
      : 'Not set — the shop works today at /shop on the app\u2019s address; search engines are honestly kept out (noindex) until a real domain exists.',
    how: [
      'Vercel project \u2192 Settings \u2192 Domains \u2192 Add \u2192 shop.repententerprise.com (a subdomain of the domain you already own — no new purchase).',
      'At your registrar, add the DNS record Vercel shows: CNAME shop \u2192 cname.vercel-dns.com.',
      'Vercel project \u2192 Settings \u2192 Environment Variables \u2192 set SHOP_HOST to shop.repententerprise.com (bare host — no https://, no trailing slash).',
      'Redeploy — the shop answers at https://shop.repententerprise.com/ and the website\u2019s Shop Online buttons point there automatically.',
    ],
  };

  const posHostSet = envSet('POS_HOST');
  const posHost: ReadinessCheck = {
    id: 'pos-host',
    title: 'Staff entrance address (POS_HOST)',
    arms: 'Where your team signs in to the till and back office.',
    status: 'INFO',
    detail: posHostSet
      ? 'Set — staff sign-in from the public website goes to your configured POS address.'
      : 'Optional — the staff sign-in link on the public website points at this deployment\u2019s vercel.app address automatically (or set POS_HOST, e.g. pos.repententerprise.com, for a memorable staff address).',
    how: [],
  };

  // ---- Shop & support ----
  const wa: ReadinessCheck = (() => {
    if (!shopConfig.supportWhatsapp || waContacts.length === 0) {
      return {
        id: 'whatsapp',
        title: 'WhatsApp support line(s)',
        arms: 'The floating click-to-chat button customers use to reach you from every shop page.',
        status: 'ACTION' as const,
        detail: shopConfig.supportWhatsapp
          ? 'The switch is on but no active contact exists — the button is hidden (no dead buttons).'
          : waContacts.length > 0
            ? 'Contacts exist but the master switch is off — the button is hidden.'
            : 'Not set up — customers have no one-tap way to reach you.',
        how: [
          'Online Shop → Support → switch it on.',
          'Add your real WhatsApp line(s) in international digits (e.g. 233241234567) with a label each.',
          'Set the prefilled message customers land in the chat with.',
        ],
        openView: 'ecommerce',
      };
    }
    const placeholderContacts = waContacts.filter((c) => PLACEHOLDER_WA_NUMBERS.has(c.phone));
    if (placeholderContacts.length > 0) {
      return {
        id: 'whatsapp',
        title: 'WhatsApp support line(s)',
        arms: 'The floating click-to-chat button customers use to reach you from every shop page.',
        status: 'ACTION' as const,
        detail: `ON with ${waContacts.length} contact${waContacts.length === 1 ? '' : 's'} — but ${placeholderContacts.map((c) => `${c.label} (${c.phone})`).join(' and ')} ${placeholderContacts.length === 1 ? 'is' : 'are'} TEST number(s) left from our verification — customers tapping the button reach nobody.`,
        how: [
          'Online Shop → Support → replace the test number(s) with your real WhatsApp line(s) in international digits (e.g. 233241234567).',
          'Use the per-row Test link to confirm each number opens your WhatsApp.',
        ],
        openView: 'ecommerce',
      };
    }
    return {
      id: 'whatsapp',
      title: 'WhatsApp support line(s)',
      arms: 'The floating click-to-chat button customers use to reach you from every shop page.',
      status: 'READY' as const,
      detail: `ON with ${waContacts.length} real contact${waContacts.length === 1 ? '' : 's'}: ${waContacts.map((c) => c.label).join(', ')}.`,
      how: [],
      openView: 'ecommerce',
    };
  })();

  const shopSwitch: ReadinessCheck = {
    id: 'shop-switch',
    title: 'Online shop master switch',
    arms: 'Whether the public shop is open for business.',
    status: 'INFO',
    detail: shopConfig.enabled
      ? `ON — the shop is live and selling${shopConfig.reviewsEnabled ? ' (product reviews are on)' : ''}.`
      : 'OFF — the public shop shows its coming-soon page (your lever in Online Shop).',
    how: [],
    openView: 'ecommerce',
  };

  const catalog: ReadinessCheck =
    publishedProducts > 0
      ? {
          id: 'online-catalog',
          title: 'Online catalog',
          arms: 'What customers can actually buy on the shop.',
          status: 'READY',
          detail: `${publishedProducts} published product${publishedProducts === 1 ? '' : 's'} · ${publishedCategories} published categor${publishedCategories === 1 ? 'y' : 'ies'} · ${publishedBundles} published bundle${publishedBundles === 1 ? '' : 's'}.`,
          how: [],
        }
      : {
          id: 'online-catalog',
          title: 'Online catalog',
          arms: 'What customers can actually buy on the shop.',
          status: 'ACTION',
          detail: 'No published products — the shop has nothing to sell yet.',
          how: ['Online Shop → Products → publish the products you want online (with images and honest descriptions).'],
          openView: 'ecommerce',
        };

  // ---- Organisation ----
  const orgBits: string[] = [];
  if (org?.phone) orgBits.push('phone');
  if (org?.address) orgBits.push('address');
  if (org?.email) orgBits.push('email');
  const orgProfile: ReadinessCheck = {
    id: 'org-profile',
    title: 'Organisation contact details',
    arms: 'Receipts, branded PDF reports, the storefront footer and click-to-call — all carry these.',
    status: org?.phone && org?.address ? 'READY' : 'ACTION',
    detail:
      orgBits.length === 0
        ? 'Phone, address and email are all blank.'
        : `${orgBits.join(', ')} set${orgBits.length < 3 ? ' — the rest are blank' : ''}.`,
    how: ['Settings → Organisation → fill the real phone, address and email (customers and receipts use them).'],
    openView: 'settings',
  };

  const branches: ReadinessCheck = {
    id: 'branches',
    title: 'Branches',
    arms: 'Where stock lives, registers open and online orders get picked up from.',
    status: 'INFO',
    detail: `${activeBranches} active branch${activeBranches === 1 ? '' : 'es'} configured.`,
    how: [],
  };

  // ---- Staff & continuity ----
  const admins: ReadinessCheck = {
    id: 'admins',
    title: 'Admin accounts',
    arms: 'Who can approve credits, change settings and manage staff — your keys to the kingdom.',
    status: adminCount >= 2 ? 'READY' : 'ACTION',
    detail:
      adminCount >= 2
        ? `${adminCount} active admins — good, no single point of failure.`
        : 'Only ONE active admin — if that account is ever lost or locked, nobody can administer the system.',
    how: adminCount >= 2
      ? []
      : [
          'Staff & Access Control → add a second trusted person as an admin (their own email + strong password).',
          'Keep at least two active admins at all times — the continuity rule.',
        ],
    openView: 'staff',
  };

  const backups: ReadinessCheck = {
    id: 'backups',
    title: 'Database backups',
    arms: 'Recovery if anything ever happens to the data.',
    status: 'INFO',
    detail: 'Neon PostgreSQL takes automatic backups on your plan (verify the retention window in the Neon console). The journal and audit-log tables are the financial record — the app never deletes them.',
    how: [
      'Neon console → your project → Backups: confirm the retention window and test a branch restore once.',
      'The Owner\u2019s Handbook (docs/OWNER-HANDBOOK.md in the GitHub repo) documents the restore outline.',
    ],
  };

  const groups: ReadinessGroup[] = [
    { id: 'money', title: 'Money & payments', blurb: 'How real money moves — online and at the till.', checks: [paystack, posMethods] },
    { id: 'messaging', title: 'Messaging & notifications', blurb: 'Reaching you and your customers automatically.', checks: [sms, smtp, cron, digest] },
    { id: 'domain', title: 'Domain & search', blurb: 'Your address on the internet — the domain is secured; connect it once and everything follows.', checks: [siteHost, shopHost, posHost] },
    { id: 'shop', title: 'Shop & support', blurb: 'The storefront your customers touch.', checks: [shopSwitch, wa, catalog] },
    { id: 'org', title: 'Organisation', blurb: 'Your details, everywhere the system shows them.', checks: [orgProfile, branches] },
    { id: 'staff', title: 'Staff & continuity', blurb: 'Keeping you in control — always.', checks: [admins, backups] },
  ];

  const all = groups.flatMap((g) => g.checks);
  const summary = {
    ready: all.filter((c) => c.status === 'READY').length,
    action: all.filter((c) => c.status === 'ACTION').length,
    info: all.filter((c) => c.status === 'INFO').length,
    total: all.length,
    actionTitles: all.filter((c) => c.status === 'ACTION').map((c) => c.title),
  };

  return { generatedAt: new Date().toISOString(), summary, groups };
});
