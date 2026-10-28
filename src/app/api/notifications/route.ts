// Repent Enterprise — notifications: org-wide notices, newest first, with unread
// count. Mark-read works per-id or all-at-once. Manual announcements are a
// settings-manage capability. No delete — history is retained.
// Developed and Powered by KINGSTECH PLC.
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, validate, audit, pagination, listResponse } from '@/lib/api';
import { db } from '@/lib/db';
import { NOTIFICATION_TYPES } from '@/lib/types';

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

  const notification = await db.notification.create({
    data: {
      orgId,
      title: data.title,
      body: data.body,
      type: data.type,
      link: data.link ?? null,
    },
  });

  await audit({
    orgId,
    userId: ctx.user.id,
    action: 'notification.created',
    entityType: 'Notification',
    entityId: notification.id,
    meta: { title: notification.title, type: notification.type },
  });

  return { id: notification.id, title: notification.title, type: notification.type, createdAt: notification.createdAt };
});
