// Repent Enterprise — storefront privacy notice (e-commerce Stage 8, audit
// §17.8 — Ghana Data Protection Act, 2012 (Act 843) launch requirement).
// Developed and Powered by KINGSTECH PLC.
//
// Honest policy: every statement below describes what the system ACTUALLY
// does (verified against the code — no aspirational copy):
//   - Account data: name, email, phone, saved addresses, order history.
//   - Guest checkout: the contact details typed into the order form.
//   - Cookies: the cart token + sign-in session only — no ad trackers.
//   - SMS: transactional order updates only; marketing is an explicit opt-in
//     box at registration, never pre-ticked, recorded in a consent ledger.
//   - Deletion: self-service on the account page; order records are kept for
//     accounting (stated plainly, as the Act expects).
// The page is indexable (a public policy) and works like every other shop
// page: server-rendered, zero client JS.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { reservationTtlHours } from '@/lib/ecommerce/orders';
import { Breadcrumbs, ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Privacy notice',
  robots: { index: true, follow: true },
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold text-slate-900">{title}</h2>
      <div className="mt-2 space-y-2 text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  );
}

export default async function ShopPrivacyPage() {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) return <ComingSoon org={org} prefix={prefix} />;

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <Breadcrumbs items={[{ name: 'Home', href: `${prefix}/` }, { name: 'Privacy notice' }]} />
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Privacy notice</h1>
        <p className="mt-2 text-sm text-slate-500">
          How {org.name} collects and looks after your personal information — in line with the Ghana
          Data Protection Act, 2012 (Act 843). This page was last updated for the launch of this online shop.
        </p>

        <Section title="Who we are">
          <p>
            {org.name} is the data controller for this online shop — the business that decides what is
            collected and why. You can reach us at the contact details in the footer of every page
            {org.phone ? (
              <> (telephone <a href={`tel:${org.phone}`} className="font-semibold text-emerald-700 hover:text-emerald-800">{org.phone}</a>)</>
            ) : null}
            {org.email ? (
              <> or by email at <a href={`mailto:${org.email}`} className="font-semibold text-emerald-700 hover:text-emerald-800">{org.email}</a></>
            ) : null}
            . The shop software is developed and operated by KINGSTECH PLC on {org.name}&apos;s instruction.
          </p>
        </Section>

        <Section title="What we collect and why">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>If you create an account:</strong> your name, email address and (optionally) phone
              number — to sign you in, prefill your checkout, and keep your order history. Your password
              is stored only as a one-way hash.
            </li>
            <li>
              <strong>When you place an order:</strong> the contact details you type at checkout (name,
              phone, email, delivery address), the items you ordered, and the amounts paid — to prepare,
              deliver and account for your order. This applies whether you are signed in or checking out
              as a guest.
            </li>
            <li>
              <strong>Saved delivery addresses:</strong> only the addresses you choose to save, to speed up
              your next checkout. Each order also keeps its own copy of the address used, so editing or
              removing a saved address never changes a past order.
            </li>
            <li>
              <strong>Order updates:</strong> we send service messages about your orders — for example
              confirmation, readiness and delivery updates, by SMS or email. These are transactional: they
              are about an order you placed, not marketing.
            </li>
            <li>
              <strong>Marketing:</strong> we send offers and news only if you ticked the optional box at
              registration. The box is never pre-ticked, and your choice (yes or no) is recorded at the
              moment you make it.
            </li>
          </ul>
        </Section>

        <Section title="Cookies">
          <p>
            This shop sets only two functional cookies: a cart token that remembers your shopping bag
            before you sign in, and a sign-in session cookie that keeps you logged in. We do not use
            advertising or tracking cookies. If you order without an account, nothing about you persists
            beyond your order record.
          </p>
        </Section>

        <Section title="Stock reservations">
          <p>
            Placing an order briefly holds the items for you for {reservationTtlHours()} hours while our
            team confirms it by phone — so the goods you ordered are not sold from under you. If an order
            is cancelled or expires, that hold is released immediately.
          </p>
        </Section>

        <Section title="How long we keep your information">
          <p>
            Your account details and saved addresses are kept until you delete your account. Your order
            records are kept for accounting and tax purposes — you can delete your account at any time
            (below), but the order records themselves (what was sold, when, and the contact details
            copied onto the order) remain part of the business&apos;s books as the law requires.
          </p>
        </Section>

        <Section title="Your rights">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>See and correct your data:</strong> your name, phone and saved addresses are on
              your <Link href={`${prefix}/account`} className="font-semibold text-emerald-700 hover:text-emerald-800">account page</Link> for
              you to review and change at any time.
            </li>
            <li>
              <strong>Delete your account:</strong> the account page has a delete option that erases
              your account, saved addresses and sign-ins immediately. Order records remain for the
              accounting reasons above.
            </li>
            <li>
              <strong>Withdraw marketing consent:</strong> deleting your account also removes your
              marketing choice. You may also contact us to be taken off any list.
            </li>
            <li>
              <strong>Complain:</strong> if you believe your information has been mishandled, contact us
              first so we can put it right. You may also complain to Ghana&apos;s Data Protection Commission.
            </li>
          </ul>
        </Section>

        <Section title="Who else sees your data">
          <p>
            Only {org.name}&apos;s staff who prepare, deliver and account for your order — the same team
            you would meet in our shop. Delivery assignments carry your delivery address and phone
            number to the person bringing your order, and nothing more. Payment card details, when
            online payment is enabled, are handled by our licensed payment provider and never reach our
            systems. We do not sell or share your personal information for anyone else&apos;s marketing.
          </p>
        </Section>

        <Section title="Security">
          <p>
            Passwords are hashed, sign-in sessions are revocable, and access to order data is restricted
            to the staff roles that need it. The shop is served over HTTPS.
          </p>
        </Section>

        <p className="mt-10 border-t border-slate-200 pt-4 text-xs text-slate-400">
          Developed and Powered by <span className="font-semibold text-slate-500">KINGSTECH PLC</span>
        </p>
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
