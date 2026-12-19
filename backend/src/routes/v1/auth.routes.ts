import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { sendSuccess } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { loginUser, logoutSession, registerUser } from '../../services/auth.service.js';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email().max(254),
  name: z.string().trim().min(2).max(100),
  campusId: z.string().trim().min(2).max(50).optional(),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

authRouter.post('/auth/register', validate(registerSchema), async (req, res) => {
  const user = await registerUser(req.body, res, {
    userAgent: req.get('user-agent'),
    ipAddress: req.ip,
  });
  return sendSuccess(res, { user }, 201);
});

authRouter.post('/auth/login', validate(loginSchema), async (req, res) => {
  const user = await loginUser(req.body, res, {
    userAgent: req.get('user-agent'),
    ipAddress: req.ip,
  });
  return sendSuccess(res, { user });
});

authRouter.post('/auth/logout', async (req, res) => {
  const rawToken = req.cookies?.[env.SESSION_COOKIE_NAME];
  await logoutSession(typeof rawToken === 'string' ? rawToken : undefined, res);
  return sendSuccess(res, { loggedOut: true });
});

authRouter.get('/auth/me', requireAuth, (req, res) => {
  return sendSuccess(res, { user: req.user });
});
