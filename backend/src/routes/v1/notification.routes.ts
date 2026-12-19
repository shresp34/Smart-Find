import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/notification.service.js';

export const notificationRouter = Router();

const idParamSchema = z.object({
  id: z.string().uuid(),
});

notificationRouter.get('/notifications', requireAuth, async (req, res) => {
  const notifications = await listUserNotifications(req.user!.id);
  return sendSuccess(res, notifications);
});

notificationRouter.patch(
  '/notifications/read-all',
  requireAuth,
  async (req, res) => {
    const result = await markAllNotificationsRead(req.user!.id);
    return sendSuccess(res, result);
  }
);

notificationRouter.patch(
  '/notifications/:id/read',
  requireAuth,
  validate(idParamSchema, 'params'),
  async (req, res) => {
    const updated = await markNotificationRead(req.user!.id, req.params.id);
    return sendSuccess(res, updated);
  }
);
