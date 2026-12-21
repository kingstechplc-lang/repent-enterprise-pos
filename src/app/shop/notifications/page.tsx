// Repent Enterprise — storefront notifications page (Task 60): the signed-in
// customer's own in-app bell list. Developed and Powered by KINGSTECH PLC.
//
// SERVER-first like the account page: the list, the unread highlighting and
// the header badge all render from the session on every request (the bell in
// the header server-reads the same count); the only island is the list itself
// whose rows are REAL links (no-JS just navigates) with a JS mark-read
// enhancement + a plain mark-all form. Every row links to a real page —
// "links opening in notifications" by design. Always noindex.
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getShopConfig, resolvePublicOrg } from '@/lib/ecommerce/catalog';
import { shopCustomerFromCookies } from '@/lib/ecommerce/customers';
import {
  listShopCustomerNotifications,
  SHOP_NOTIFICATION_PAGE_SIZE,
} from '@/lib/ecommerce/customer-notifications';
import { ClosedShop, ComingSoon, ShopFooter, ShopHeader, shopPrefix } from '../_lib';
import { ShopNotificationsList, type ShopNotificationView } from '../client-islands';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Your notifications',
  robots: { index: false, follow: true },
};

export default async function ShopNotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const org = await resolvePublicOrg();
  if (!org) return <ClosedShop />;

  const config = await getShopConfig(org.id);
  const prefix = await shopPrefix();
  if (!config.enabled) return <ComingSoon org={org} prefix={prefix} />;

  const customer = await shopCustomerFromCookies(org.id);
  if (!customer) {
    redirect(`${prefix}/login?next=notifications`);
  }

  const sp = await searchParams;
  const requested = Math.max(1, Math.floor(Number(typeof sp.page === 'string' ? sp.page : '1')) || 1);
  const pageSize = SHOP_NOTIFICATION_PAGE_SIZE;
  const { items, total, unreadCount } = await listShopCustomerNotifications(org.id, customer.id, requested, pageSize);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requested, totalPages);

  const views: ShopNotificationView[] = items.map((n) => ({
    id: n.id,
    event: n.event,
    type: n.type,
    title: n.title,
    body: n.body,
    link: n.link,
    isRead: n.isRead,
    createdAtLabel: new Date(n.createdAt).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  }));

  return (
    <div className="flex min-h-dvh flex-col">
      <ShopHeader org={org} categories={[]} prefix={prefix} cartCount={0} />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        <p className="text-xs text-slate-500">
          <Link href={`${prefix}/`} className="hover:text-emerald-700">Home</Link> / <span aria-current="page" className="font-medium text-slate-700">Notifications</span>
        </p>
        <div className="mt-4">
          <h1 className="text-2xl font-bold sm:text-3xl">Your notifications</h1>
          <p className="mt-1 text-sm text-slate-500">
            Order updates, return decisions and review news — with links that take you straight to the details.
            {unreadCount > 0 ? ` You have ${unreadCount} unread.` : ''}
          </p>
        </div>

        <section aria-labelledby="notif-list-heading" className="mt-6">
          <h2 id="notif-list-heading" className="sr-only">Notification list</h2>
          <ShopNotificationsList items={views} prefix={prefix} unreadCount={unreadCount} />

          {totalPages > 1 && (
            <nav aria-label="Notification pages" className="mt-6 flex items-center justify-between text-sm">
              {page > 1 ? (
                <Link href={`${prefix}/notifications?page=${page - 1}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-600 transition hover:border-emerald-400 hover:text-emerald-700">
                  ← Newer
                </Link>
              ) : <span />}
              <span className="text-slate-500">
                Page {page} of {totalPages}
              </span>
              {page < totalPages ? (
                <Link href={`${prefix}/notifications?page=${page + 1}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-600 transition hover:border-emerald-400 hover:text-emerald-700">
                  Older →
                </Link>
              ) : <span />}
            </nav>
          )}
        </section>
      </main>

      <ShopFooter org={org} prefix={prefix} />
    </div>
  );
}
