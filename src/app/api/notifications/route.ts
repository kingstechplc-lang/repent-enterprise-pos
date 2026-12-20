// Repent Enterprise — notifications: org-wide notices, newest first, with unread
// count. Mark-read works per-id or all-at-once. Manual announcements are a
// settings-manage capability and are dispatched through notify() so the
// admin-configured methods (In-app / Email per event) apply. No delete —
// history is retained.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, audit, pagination, listResponse, ApiError } from '@/lib/api';
import { db } from '@/lib/db';
import { NOTIFICATION_TYPES } from '@/lib/types';
import { notify } from '@/lib/notifications';

export const GET = route({ permission: 'notifications.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const sp = ctx.searchParams;
  const { page, pageSize, take, skip } = pagination(sp, 25);
  const type = sp.get('type')?.trim() ?? '';
  const unread = sp.get('unread'); // 'true' = only unread

  const where: Prisma.NotificationWhereInput = {
    orgId,
    ...(type && NOTIFICATION_TYPES.includes(type as any) ? { type } : {}),
    ...(unread === 'true' ? { isRead: false } : {}),
  };

  const [rows, total, unreadCount] = await Promise.all([
    db.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip }),
    db.notification.count({ where }),
    db.notification.count({ where: { orgId, isRead: false } }),
  ]);

  return {
    ...listResponse(rows, total, page, pageSize),
    unreadCount,
  };
});

const markReadSchema = z.object({
  ids: z.array(z.string()).max(500, 'Too many notifications in one request.').optional(),
  all: z.boolean().optional(),
}).refine((d) => d.all || (d.ids && d.ids.length > 0), { message: 'Provide notification ids or all=true.' });

export const PATCH = route({ permission: 'notifications.view' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(markReadSchema, ctx.body);

  const where: Prisma.NotificationWhereInput = {
    orgId,
    isRead: false,
    ...(data.all ? {} : { id: { in: data.ids! } }),
  };
  const result = await db.notification.updateMany({ where, data: { isRead: true } });

  return { updated: result.count };
});

const createSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(160, 'Title must be at most 160 characters.'),
  body: z.string().trim().min(3, 'Body must be at least 3 characters.').max(2000, 'Body must be at most 2000 characters.'),
  type: z.enum(NOTIFICATION_TYPES).default('INFO'),
  link: z.string().trim().max(300).nullish(),
});

export const POST = route({ permission: 'settings.manage' }, async (ctx) => {
  const orgId = ctx.user.orgId!;
  const data = validate(createSchema, ctx.body);

  // Dispatch through the shared path: the admin's per-event methods
  // (In-app / Email) apply to announcements like any other event.
  // The row stays org-wide (userId null) exactly like legacy announcements.
  const result = await notify({
    orgId,
    event: 'ANNOUNCEMENT',
    title: data.title,
    body: data.body,
    type: data.type, // keep the manager's chosen INFO/WARNING/CRITICAL severity
    link: data.link ?? null,
  });

  if (!result.inApp.created && !result.email.attempted) {
    throw new ApiError(400, 'ALL_METHODS_OFF', 'Announcements have In-app and Email both turned off in Delivery Methods. Enable at least one method and try again.');
  }

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'notification.created',
    entityType: 'Notification',
    entityId: result.inApp.notificationId ?? undefined,
    meta: { title: data.title, type: data.type, emailStatus: result.email.attempted ? result.email.status : 'off' },
  });

  return {
    id: result.inApp.notificationId ?? null,
    title: data.title,
    type: data.type,
    emailStatus: result.email.attempted ? result.email.status : 'off',
    createdAt: new Date().toISOString(),
  };
});
