import type { NotificationType } from '@prisma/client';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  relatedReportId?: string;
  relatedClaimId?: string;
}

export async function createNotification(input: CreateNotificationInput) {
  return prisma.notification.create({
    data: {
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      relatedReportId: input.relatedReportId ?? null,
      relatedClaimId: input.relatedClaimId ?? null,
    },
  });
}

export async function listUserNotifications(userId: string) {
  return prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}

export async function markNotificationRead(userId: string, notificationId: string) {
  const existing = await prisma.notification.findUnique({
    where: { id: notificationId },
  });
  if (!existing) {
    throw Errors.notFound('Notification not found');
  }
  if (existing.userId !== userId) {
    throw Errors.forbidden('Cannot modify another user notification');
  }
  if (existing.isRead) {
    return existing;
  }
  return prisma.notification.update({
    where: { id: notificationId },
    data: { isRead: true, readAt: new Date() },
  });
}

export async function markAllNotificationsRead(userId: string) {
  const result = await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return { updatedCount: result.count };
}
