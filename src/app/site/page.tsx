// Repent Enterprise — public marketing website (Task 79).
// Developed and Powered by KINGSTECH PLC.
//
// The business's public face: a conversion-focused landing page that markets
// the RETAILER — a general Ghanaian merchant stocking provisions, books &
// stationery, mother & babycare, antenatal & postnatal and household goods —
// and funnels visitors to the storefront (/shop), the phone line and the
// physical store. Grounded in live org data when the database is reachable;
// a fully-designed static fallback otherwise (see _lib.ts). The owner
// replaces the hero / department imagery from Website & Content → Assets.
//
// SEO: server-rendered semantic HTML (one h1, sectioned h2s), JSON-LD
// structured data (Organization + Store + WebSite + FAQPage), descriptive
// alt text, internal links to the shop's crawlable catalogue, and metadata
// owned by the site layout. Honest pre-launch policy: the page declares
// noindex until the owner configures SITE_HOST (the real public domain).
import Image from 'next/image';
import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from '@/components/ui/accordion';
import {
  ArrowRight, BadgeCheck, Boxes, CheckCircle2, Clock, Gift, GraduationCap, HeartHandshake,
  MapPin, MessageCircle, Newspaper, Phone, ShieldCheck, ShoppingBag, ShoppingBasket,
  Sparkles, Star, Store, Truck, Wallet,
} from 'lucide-react';
import { getSiteData, siteHost, sitePrefix, shopHref, staffSignInHref } from './_lib';
import { Reveal } from './_components/reveal';
import { SiteHeader } from './_components/site-header';
import { SiteFooter } from './_components/site-footer';
import { PostCard } from './_components/post-card';
import { ContactForm } from './_components/contact-form';
import { NewsletterForm } from './_components/newsletter-form';

export const dynamic = 'force-dynamic';

// ---------------------------------------------------------------------------
// Marketing copy (single source so JSON-LD and visible text always agree).
// These are the DESIGNED DEFAULTS — the CMS rows in the database replace them
// the moment the owner writes real content (Website & Content admin module).
// ---------------------------------------------------------------------------
const FAQS: { q: string; a: string }[] = [
  {
    q: 'Where do you deliver?',
    // Task 86: the business is officially based in TEPA (owner-confirmed) —
    // the fast, free delivery zone is Tepa and its surrounding communities;
    // beyond that, honest nationwide courier service.
    a: 'We deliver across Ghana. Orders within Tepa and nearby communities are delivered fast and free — typically the same or next working day; regional deliveries are dispatched promptly through trusted courier partners. You can also pick up your order from our physical store free of charge.',
  },
  {
    q: 'How can I pay for my order?',
    a: 'Pay the way that suits you: Mobile Money, debit/credit card through a secure payment gateway, or cash on delivery in serviceable areas. All online payments are processed securely — your details are never stored on our servers.',
  },
  {
    q: 'Are your products genuine and fresh?',
    a: 'Yes. We source from authorised distributors and reputable brands, and our inventory system tracks every batch and expiry date — from rice and cooking oil to baby formula — so what leaves our shelves is always genuine, fresh and safe.',
  },
  {
    q: 'Do you sell wholesale or in bulk?',
    a: 'Yes. Shops, schools, hospitals and institutions can order in bulk at discounted wholesale prices. Call or message us with your list and we will prepare a quotation for you.',
  },
  {
    q: 'Can I visit your physical store?',
    a: 'Absolutely — we would love to welcome you. Visit us at our store location to shop in person, see products first-hand and get friendly advice from our team.',
  },
  {
    q: 'How do I know my order went through?',
    a: 'After checkout you receive an order confirmation immediately on screen, and our team follows up by phone or WhatsApp to confirm delivery details. You can also review every order in your account page on the online shop.',
  },
];

const TESTIMONIALS = [
  {
    name: 'Ama', area: 'Tepa',
    quote: 'I ordered our full month of provisions online — rice, oil, milk, soap — and everything arrived the next day, fresh and exactly as described. It saved me a whole day of market time.',
  },
  {
    name: 'Efua', area: 'Kumasi',
    quote: 'The best place to buy school books and stationery in bulk. Genuine titles, fair prices, and the team even helped me pick the right exercise books for my son’s class.',
  },
  {
    name: 'Yaw', area: 'Tema',
    quote: 'I buy household goods for my shop in bulk from Repent Enterprise. Wholesale prices are honest and they never miss a delivery. A very reliable partner.',
  },
];

export default async function MarketingSitePage() {
  const data = await getSiteData();
  const prefix = await sitePrefix();
  const host = siteHost();
  const base = host ? `https://${host}` : '';
  // Task 87 — the shop's own address when its domain is connected
  // (https://shop.repententerprise.com/…), else the path-based /shop.
  const shop = shopHref();
  const phone = data.phone;
  const phoneHref = phone ? `tel:${phone.replace(/\s+/g, '')}` : null;
  const whatsappHref = data.whatsapp
    ? `https://wa.me/${data.whatsapp.replace(/[^\d]/g, '')}?text=${encodeURIComponent('Hello Repent Enterprise! I would like to make an enquiry.')}`
    : null;
  // CMS content, with the designed defaults as fallback (empty table → the
  // static copy below; unreachable DB → the same — never a broken section).
  const faqs = data.faqs.length > 0 ? data.faqs : FAQS;
  const testimonials =
    data.testimonials.length > 0
      ? data.testimonials
      : TESTIMONIALS.map((t) => ({ ...t, rating: 5 }));
  const heroTitle = data.settings.heroTitle;
  const heroSubtitle = data.settings.heroSubtitle;
  // Absolute URL for structured data — admin-uploaded overrides may already be
  // absolute (Cloudinary / Vercel Blob); only same-origin paths get the base.
  const absUrl = (p: string) => (p.startsWith('/') ? `${base}${p}` : p);

  // ---- Structured data (Organization + Store + WebSite + FAQPage) ----
  const jsonLd: Record<string, unknown>[] = [
    {
      '@type': 'Organization',
      '@id': `${base || ''}#org`,
      name: data.orgName,
      ...(base ? { url: base } : {}),
      ...(base ? { logo: `${base}/brand/logo-emblem-640.png` } : {}),
      description: data.tagline,
      ...(phone ? { contactPoint: { '@type': 'ContactPoint', telephone: phone, contactType: 'customer service', areaServed: 'GH' } } : {}),
    },
    {
      '@type': 'Store',
      '@id': `${base || ''}#store`,
      name: data.orgName,
      image: absUrl(data.heroImage),
      ...(base ? { url: base } : {}),
      ...(phone ? { telephone: phone } : {}),
      ...(data.address ? { address: { '@type': 'PostalAddress', streetAddress: data.address, addressCountry: 'GH' } } : {}),
      priceRange: 'GH₵',
      currenciesAccepted: 'GHS',
      paymentAccepted: 'Cash, Mobile Money, Credit Card, Debit Card',
      areaServed: { '@type': 'Country', name: 'Ghana' },
    },
  ];
  if (base) {
    jsonLd.push({
      '@type': 'WebSite',
      '@id': `${base}#website`,
      url: base,
      name: data.orgName,
      publisher: { '@id': `${base}#org` },
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: shopHref('/search?q={search_term_string}') },
        'query-input': 'required name=search_term_string',
      },
    });
  }
  jsonLd.push({
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-gold-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-navy-950"
      >
        Skip to content
      </a>
      <SiteHeader
        orgName={data.orgName}
        phone={phone}
        staffHref={staffSignInHref()}
        shopHref={shop}
        prefix={prefix}
        announcement={data.settings.announcement}
        extraNav={[
          { href: `${prefix}/blog`, label: 'Blog' },
          ...data.navPages.map((p) => ({ href: `${prefix}/pages/${p.slug}`, label: p.label })),
        ]}
      />
      <main id="main" className="flex-1">
        {/* ================================================= HERO */}
        <section id="top" aria-labelledby="hero-heading" className="relative scroll-mt-28 overflow-hidden bg-navy-950">
          {/* Ambient gold glows */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-gold-500/10 blur-3xl animate-hero-drift" />
            <div className="absolute -right-24 top-40 h-80 w-80 rounded-full bg-gold-400/10 blur-3xl animate-hero-drift-alt" />
            <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold-500/40 to-transparent" />
          </div>
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-2 lg:gap-8 lg:pb-24 lg:pt-20">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-gold-400/30 bg-gold-500/10 px-3 py-1 text-xs font-semibold text-gold-300 animate-hero-in animate-hero-in-1">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Trusted by homes, schools &amp; businesses
              </p>
              <h1 id="hero-heading" className="mt-5 font-serif text-4xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl lg:text-[3.4rem] animate-hero-in animate-hero-in-2">
                {heroTitle ? (
                  heroTitle
                ) : (
                  <>
                    Everything your family needs,{' '}
                    <span className="bg-gradient-to-r from-gold-300 via-gold-200 to-gold-400 bg-clip-text text-transparent">
                      all in one place
                    </span>
                  </>
                )}
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-navy-100 sm:text-lg animate-hero-in animate-hero-in-3">
                {heroSubtitle ?? (
                  <>
                    {data.orgName} brings you genuine provisions, books &amp; stationery, babycare and
                    household essentials — with fair prices, friendly advice, and the convenience of
                    shopping online from anywhere in Ghana.
                  </>
                )}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3 animate-hero-in animate-hero-in-4">
                <a
                  href={shop}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 px-6 py-3.5 text-sm font-bold text-navy-950 shadow-lg shadow-gold-500/25 transition hover:from-gold-400 hover:to-gold-500 hover:shadow-gold-400/30"
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" /> Shop Online Now
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
                {phoneHref ? (
                  <a
                    href={phoneHref}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-6 py-3.5 text-sm font-semibold text-white transition hover:border-gold-400/60 hover:text-gold-300"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" /> Call {phone}
                  </a>
                ) : (
                  <a
                    href={shop}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-6 py-3.5 text-sm font-semibold text-white transition hover:border-gold-400/60 hover:text-gold-300"
                  >
                    Browse the catalogue <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-[13px] text-navy-100 animate-hero-in animate-hero-in-5">
                {['Genuine brands, batch & expiry tracked', 'Nationwide delivery', 'Mobile Money · Card · Cash on delivery'].map((t) => (
                  <li key={t} className="flex items-center gap-1.5 whitespace-nowrap">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-gold-400" aria-hidden="true" /> {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative mx-auto w-full max-w-lg lg:max-w-none animate-hero-image">
              <div className="relative overflow-hidden rounded-3xl ring-1 ring-gold-400/30 shadow-2xl shadow-navy-950/60">
                {/* Admin-managed hero image (Website & Content → Assets): same-origin
                    paths go through next/image; absolute provider URLs (Cloudinary /
                    Vercel Blob) render as plain <img> with the same styling. The
                    slow breathe zoom lives on the image itself so BOTH paths animate. */}
                {data.heroImage.startsWith('/') ? (
                  <Image
                    src={data.heroImage}
                    alt={data.heroAlt}
                    width={1344}
                    height={768}
                    priority
                    className="h-auto w-full object-cover animate-hero-breathe"
                  />
                ) : (
                  <img
                    src={data.heroImage}
                    alt={data.heroAlt}
                    className="h-auto w-full object-cover animate-hero-breathe"
                  />
                )}
                <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-navy-950/30 via-transparent to-transparent" />
              </div>
              <div className="absolute -bottom-4 left-4 flex items-center gap-2.5 rounded-2xl bg-white/95 px-4 py-3 shadow-xl backdrop-blur animate-hero-float sm:left-6">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                  <Truck className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="text-[13px] font-bold text-navy-900">Fast &amp; free delivery in Tepa<span className="block font-medium text-navy-500">And nationwide courier across Ghana</span></span>
              </div>
              <div className="absolute -top-4 right-4 hidden items-center gap-2 rounded-2xl bg-gold-500 px-4 py-2.5 shadow-xl animate-hero-float sm:flex" style={{ animationDelay: '-3.1s' }}>
                <Star className="h-4 w-4 fill-navy-950 text-navy-950" aria-hidden="true" />
                <span className="text-[13px] font-bold text-navy-950">Quality you can trust</span>
              </div>
            </div>
          </div>
          {/* Stats band */}
          <div className="border-t border-white/10 bg-navy-900/60">
            <dl className="mx-auto grid max-w-7xl grid-cols-2 gap-px px-4 sm:px-6 md:grid-cols-4">
              {[
                { icon: ShoppingBasket, dt: 'Everything under one roof', dd: 'Provisions, books, babycare & more' },
                { icon: GraduationCap, dt: 'Books & stationery', dd: 'For students, schools & offices' },
                { icon: Truck, dt: 'Fast delivery', dd: 'Free around Tepa · nationwide beyond' },
                { icon: ShieldCheck, dt: 'Secure payments', dd: 'MoMo · Card · Cash' },
              ].map((s, i) => (
                <div key={s.dt} className="flex items-center gap-3 py-5 md:justify-center animate-hero-in" style={{ animationDelay: `${0.32 + i * 0.1}s` }}>
                  <s.icon className="h-5 w-5 shrink-0 text-gold-400" aria-hidden="true" />
                  <div>
                    <dt className="text-sm font-bold text-white">{s.dt}</dt>
                    <dd className="text-xs text-navy-200">{s.dd}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ================================================= VALUE STRIP */}
        <section aria-label="Our promises" className="border-b border-navy-50 bg-white">
          <ul className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
            {[
              { icon: BadgeCheck, t: 'Genuine products', d: 'Sourced from authorised distributors — never imitations.' },
              { icon: Wallet, t: 'Honest prices', d: 'Fair, everyday pricing with regular promotions and bundles.' },
              { icon: Truck, t: 'Fast delivery', d: 'Fast and free in and around Tepa — with nationwide courier service for the rest of Ghana.' },
              { icon: HeartHandshake, t: 'Family-friendly service', d: 'Patient, practical advice from people who care.' },
            ].map((v) => (
              <li key={v.t} className="flex items-start gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gold-100 text-gold-700">
                  <v.icon className="h-5.5 w-5.5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-sm font-bold text-navy-900">{v.t}</span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-navy-500">{v.d}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* ================================================= CATEGORIES */}
        <section id="categories" aria-labelledby="categories-heading" className="scroll-mt-28 bg-gradient-to-b from-navy-50/60 via-white to-white">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-gold-600">Browse by department</p>
              <h2 id="categories-heading" className="mt-3 text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                Everything for your home, school &amp; family
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-center text-[15px] leading-relaxed text-navy-500">
                Provisions and groceries, books &amp; stationery, mother &amp; babycare, maternity care and
                household goods — explore our carefully stocked shelves.
              </p>
            </Reveal>
            <ul className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {data.categories.map((c, i) => (
                <Reveal as="li" key={c.name} delay={i * 60}>
                  <a href={c.href} className="group block overflow-hidden rounded-2xl border border-navy-100 bg-white shadow-sm transition hover:-translate-y-1 hover:border-gold-300 hover:shadow-xl hover:shadow-navy-900/10">
                    <div className="relative aspect-[4/3] overflow-hidden bg-navy-50">
                      {c.image.startsWith('/') ? (
                        <Image
                          src={c.image}
                          alt={c.alt}
                          fill
                          sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                          className="object-cover transition duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <img
                          src={c.image}
                          alt={c.alt}
                          className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105"
                        />
                      )}
                      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-navy-950/55 to-transparent" />
                      <span className="absolute bottom-3 left-4 text-sm font-extrabold text-white drop-shadow">{c.name}</span>
                    </div>
                    <div className="flex items-start justify-between gap-3 p-5">
                      <p className="text-[13.5px] leading-relaxed text-navy-500">{c.blurb}</p>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-navy-50 text-navy-900 transition group-hover:bg-gold-500 group-hover:text-navy-950">
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </div>
                  </a>
                </Reveal>
              ))}
            </ul>
            <div className="mt-9 text-center">
              <a
                href={shop}
                className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-6 py-3 text-sm font-bold text-white shadow-md transition hover:bg-navy-800"
              >
                See the full catalogue <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>

        {/* ================================================= WHY US */}
        <section id="why" aria-labelledby="why-heading" className="scroll-mt-28 bg-navy-950">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-gold-400">Why customers choose us</p>
              <h2 id="why-heading" className="mt-3 text-center font-serif text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                More than a shop — a partner for your home, school &amp; business
              </h2>
            </Reveal>
            <ul className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  icon: ShieldCheck, t: 'Freshness guaranteed',
                  d: 'Our inventory system tracks every batch and expiry date — from rice and cooking oil to baby formula and skincare — so what leaves our shelves is always fresh and safe.',
                },
                {
                  icon: Store, t: 'Real stock, in real time',
                  d: 'What you see online is what we actually have — our shelves and the website share one live inventory, so orders are never cancelled for stock-outs.',
                },
                {
                  icon: Wallet, t: 'Fair, transparent pricing',
                  d: 'The price you see is the price you pay. Watch out for our promotions and bundles for even better value.',
                },
                {
                  icon: HeartHandshake, t: 'Advice you can trust',
                  d: 'Unsure which product fits your needs — the right textbook, diaper size or bulk pack? Ask our team — we help you choose right, not spend more.',
                },
              ].map((f, i) => (
                <Reveal as="li" key={f.t} delay={i * 60}>
                  <article className="h-full rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur transition hover:border-gold-400/40 hover:bg-white/[0.08]">
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gold-500/15 text-gold-300">
                      <f.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 text-[15px] font-bold text-white">{f.t}</h3>
                    <p className="mt-2 text-[13.5px] leading-relaxed text-navy-200">{f.d}</p>
                  </article>
                </Reveal>
              ))}
            </ul>
          </div>
        </section>

        {/* ================================================= HOW ORDERING WORKS */}
        <section aria-labelledby="how-heading" className="bg-white">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <h2 id="how-heading" className="text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                Ordering online is as easy as 1-2-3
              </h2>
            </Reveal>
            <ol className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
              {[
                { icon: ShoppingBag, t: 'Browse & add to cart', d: 'Explore the catalogue, compare products and add what your family needs to the cart.' },
                { icon: Wallet, t: 'Checkout securely', d: 'Pay with Mobile Money, card, or cash on delivery — your details stay protected end to end.' },
                { icon: Truck, t: 'Receive & enjoy', d: 'We confirm instantly and deliver to your door — or collect free from our store.' },
              ].map((s, i) => (
                <Reveal as="li" key={s.t} delay={i * 90}>
                  <article className="relative h-full rounded-2xl border border-navy-100 bg-gradient-to-b from-navy-50/70 to-white p-7">
                    <span aria-hidden="true" className="absolute right-6 top-5 font-serif text-5xl font-extrabold text-navy-100">{i + 1}</span>
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-gold-400 to-gold-600 text-navy-950 shadow-md">
                      <s.icon className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <h3 className="mt-5 text-base font-bold text-navy-900">{s.t}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-navy-500">{s.d}</p>
                  </article>
                </Reveal>
              ))}
            </ol>
          </div>
        </section>

        {/* ================================================= SERVICES */}
        <section id="services" aria-labelledby="services-heading" className="scroll-mt-28 bg-gradient-to-b from-navy-50/70 via-white to-white">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-gold-600">What we offer</p>
              <h2 id="services-heading" className="mt-3 text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                Serving families and businesses alike
              </h2>
            </Reveal>
            <ul className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: Store, t: 'In-store shopping', d: 'Visit our physical store and shop in person with friendly, unhurried service.' },
                { icon: ShoppingBag, t: 'Online shop & delivery', d: 'Order from your phone — fast, free delivery around Tepa, courier service nationwide.' },
                { icon: Boxes, t: 'Wholesale & bulk', d: 'Discounted bulk pricing for shops, schools, hospitals and institutions.' },
                { icon: Gift, t: 'Promotions & bundles', d: 'Seasonal offers, back-to-school deals and gift-ready packages at great value.' },
              ].map((s, i) => (
                <Reveal as="li" key={s.t} delay={i * 60}>
                  <article className="h-full rounded-2xl border border-navy-100 bg-white p-6 shadow-sm transition hover:-translate-y-1 hover:border-gold-300 hover:shadow-lg">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-navy-900 text-gold-300">
                      <s.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 text-[15px] font-bold text-navy-900">{s.t}</h3>
                    <p className="mt-2 text-[13.5px] leading-relaxed text-navy-500">{s.d}</p>
                  </article>
                </Reveal>
              ))}
            </ul>
          </div>
        </section>

        {/* ================================================= BLOG (CMS) */}
        {data.recentPosts.length > 0 && (
          <section id="news" aria-labelledby="news-heading" className="bg-gradient-to-b from-white via-navy-50/60 to-white">
            <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
              <Reveal>
                <p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-gold-600">From our blog</p>
                <h2 id="news-heading" className="mt-3 text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                  News, guides &amp; helpful know-how
                </h2>
                <p className="mx-auto mt-4 max-w-2xl text-center text-[15px] leading-relaxed text-navy-500">
                  Practical advice, new-arrival highlights and shop news — written by our team for Ghanaian homes, schools and businesses.
                </p>
              </Reveal>
              <ul className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {data.recentPosts.map((p, i) => (
                  <Reveal as="li" key={p.slug} delay={i * 60} className="h-full">
                    <PostCard post={p} prefix={prefix} priority={i === 0} />
                  </Reveal>
                ))}
              </ul>
              <div className="mt-9 text-center">
                <a
                  href={`${prefix}/blog`}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-6 py-3 text-sm font-bold text-white shadow-md transition hover:bg-navy-800"
                >
                  <Newspaper className="h-4 w-4" aria-hidden="true" /> All posts &amp; announcements <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            </div>
          </section>
        )}

        {/* ================================================= CTA BAND */}
        <section aria-labelledby="cta-heading" className="relative overflow-hidden">
          <div className="bg-gradient-to-r from-gold-600 via-gold-500 to-gold-400 px-4 py-12 sm:px-6 lg:py-14">
            <div className="mx-auto flex max-w-5xl flex-col items-center gap-6 text-center">
              <h2 id="cta-heading" className="font-serif text-2xl font-extrabold tracking-tight text-navy-950 sm:text-3xl">
                Ready to shop?
              </h2>
              <p className="max-w-2xl text-sm font-medium text-navy-900/80 sm:text-[15px]">
                Browse our full catalogue online — provisions, books &amp; stationery, babycare and
                household goods, delivered to your door anywhere in Ghana.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <a
                  href={shop}
                  className="inline-flex items-center gap-2 rounded-xl bg-navy-950 px-7 py-3.5 text-sm font-bold text-white shadow-lg transition hover:bg-navy-900"
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" /> Start shopping
                </a>
                {whatsappHref && (
                  <a
                    href={whatsappHref}
                    className="inline-flex items-center gap-2 rounded-xl border-2 border-navy-950/70 px-7 py-3.5 text-sm font-bold text-navy-950 transition hover:bg-navy-950/5"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" /> Chat with us
                  </a>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ================================================= TESTIMONIALS */}
        <section id="reviews" aria-labelledby="reviews-heading" className="scroll-mt-28 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-gold-600">Kind words</p>
              <h2 id="reviews-heading" className="mt-3 text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                What our customers say
              </h2>
            </Reveal>
            <ul className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
              {testimonials.map((t, i) => (
                <Reveal as="li" key={`${t.name}-${i}`} delay={i * 80}>
                  <figure className="flex h-full flex-col rounded-2xl border border-navy-100 bg-gradient-to-b from-white to-navy-50/50 p-7 shadow-sm">
                    <div className="flex gap-0.5 text-gold-500" aria-label={`${t.rating} out of 5 stars`}>
                      {Array.from({ length: t.rating }).map((_, s) => (
                        <Star key={s} className="h-4 w-4 fill-gold-500 text-gold-500" aria-hidden="true" />
                      ))}
                    </div>
                    <blockquote className="mt-4 flex-1 text-sm leading-relaxed text-navy-700">
                      &ldquo;{t.quote}&rdquo;
                    </blockquote>
                    <figcaption className="mt-5 flex items-center gap-3 border-t border-navy-100 pt-4">
                      <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-gold-400 to-gold-600 text-sm font-extrabold text-navy-950">
                        {t.name.charAt(0)}
                      </span>
                      <span className="text-[13px] font-bold text-navy-900">
                        {t.name} <span className="font-medium text-navy-400">· {t.area}</span>
                      </span>
                    </figcaption>
                  </figure>
                </Reveal>
              ))}
            </ul>
          </div>
        </section>

        {/* ================================================= FAQ */}
        <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-28 bg-navy-50/70">
          <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <h2 id="faq-heading" className="text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                Frequently asked questions
              </h2>
            </Reveal>
            <Accordion type="single" collapsible className="mt-9 space-y-3">
              {faqs.map((f, i) => (
                <AccordionItem
                  key={f.q}
                  value={`q-${i}`}
                  className="rounded-2xl border border-navy-100 bg-white px-5 shadow-sm data-[state=open]:border-gold-300"
                >
                  <AccordionTrigger className="py-4 text-left text-[15px] font-bold text-navy-900 hover:text-emerald-800 hover:no-underline">
                    {f.q}
                  </AccordionTrigger>
                  <AccordionContent className="pb-5 text-sm leading-relaxed text-navy-500">
                    {f.a}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </section>

        {/* ================================================= VISIT / CONTACT */}
        <section id="visit" aria-labelledby="visit-heading" className="scroll-mt-28 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
            <Reveal>
              <p className="text-center text-xs font-bold uppercase tracking-[0.2em] text-gold-600">Visit or contact us</p>
              <h2 id="visit-heading" className="mt-3 text-center font-serif text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
                We would love to serve you
              </h2>
            </Reveal>
            <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-2">
              <ul className="grid content-start grid-cols-1 gap-5 sm:grid-cols-2">
                {[
                  {
                    icon: MapPin, t: 'Our store',
                    body: data.address ?? 'Visit our store in Tepa — ask us for directions by phone or WhatsApp and we will guide you.',
                    href: null,
                  },
                  {
                    icon: Phone, t: 'Call us',
                    body: phone ? `Talk to our team on ${phone} — orders, wholesale quotes and advice.` : 'Call us to place orders, request wholesale quotes or ask for advice.',
                    href: phoneHref,
                    action: 'Call now',
                  },
                  {
                    icon: MessageCircle, t: 'WhatsApp',
                    body: 'Message us anytime — product availability, order status, bulk price lists.',
                    href: whatsappHref,
                    action: 'Chat on WhatsApp',
                  },
                  {
                    icon: Clock, t: 'Opening hours',
                    body: data.settings.openingHours ??
                      'Monday to Saturday, 8:00 am – 7:00 pm. Sundays and public holidays, 10:00 am – 5:00 pm.',
                    href: null,
                  },
                ].map((c, i) => (
                  <Reveal as="li" key={c.t} delay={i * 60}>
                    <article className="flex h-full items-start gap-4 rounded-2xl border border-navy-100 bg-white p-6 shadow-sm">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gold-100 text-gold-700">
                        <c.icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-[15px] font-bold text-navy-900">{c.t}</h3>
                        <p className="mt-1.5 text-[13.5px] leading-relaxed text-navy-500">{c.body}</p>
                        {c.href && (
                          <a
                            href={c.href}
                            className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-bold text-emerald-700 transition hover:text-emerald-800"
                          >
                            {c.action} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </article>
                  </Reveal>
                ))}
              </ul>
              {/* The real contact form — submissions land in the owner's
                  Website & Content → Inbox (Task 83). */}
              <Reveal delay={120}>
                <div className="rounded-2xl border border-navy-100 bg-gradient-to-b from-navy-50/60 to-white p-6 shadow-sm sm:p-8">
                  <h3 className="font-serif text-xl font-bold text-navy-900">Send us a message</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-navy-500">
                    Wholesale quotes, product questions, delivery requests — write once, we reply fast.
                  </p>
                  <div className="mt-6">
                    <ContactForm />
                  </div>
                </div>
              </Reveal>
            </div>
          </div>
        </section>
      </main>

      {/* ================================================= NEWSLETTER BAND */}
      <section aria-labelledby="newsletter-heading" className="bg-navy-950">
        <div className="mx-auto flex max-w-7xl flex-col items-center gap-6 px-4 py-12 text-center sm:px-6">
          <div className="pointer-events-none" aria-hidden="true">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gold-500/15 text-gold-300">
              <Newspaper className="h-6 w-6" aria-hidden="true" />
            </span>
          </div>
          <div>
            <h2 id="newsletter-heading" className="font-serif text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              Stay in the loop
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-navy-200">
              New arrivals, seasonal offers and practical tips — straight from our team in Ghana to your inbox. No spam, unsubscribe anytime.
            </p>
          </div>
          <NewsletterForm source="home" />
        </div>
      </section>

      <SiteFooter
        orgName={data.orgName}
        tagline={data.tagline}
        address={data.address}
        phone={phone}
        phoneHref={phoneHref}
        whatsappHref={whatsappHref}
        staffHref={staffSignInHref()}
        shopHref={shop}
        prefix={prefix}
        navPages={data.navPages}
        categories={data.categories}
      />
    </>
  );
}
