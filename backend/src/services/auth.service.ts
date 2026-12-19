import type { Response } from 'express';
import { env } from '../config/env.js';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../lib/crypto.js';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export interface RegisterInput {
  email: string;
  name: string;
  campusId?: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

function setSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
  res.cookie(env.SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    expires: expiresAt,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(env.SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
  });
}

async function createSessionForUser(
  userId: string,
  meta?: { userAgent?: string; ipAddress?: string }
) {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);

  await prisma.session.create({
    data: {
      tokenHash,
      userId,
      expiresAt,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
    },
  });

  return { rawToken, expiresAt };
}

export async function registerUser(
  input: RegisterInput,
  res: Response,
  meta?: { userAgent?: string; ipAddress?: string }
) {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw Errors.conflict('An account with this email already exists');
  }

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      email: normalizedEmail,
      name: input.name.trim(),
      campusId: input.campusId?.trim() || null,
      passwordHash,
      role: 'STUDENT',
    },
    select: {
      id: true,
      email: true,
      name: true,
      campusId: true,
      role: true,
      createdAt: true,
    },
  });

  const session = await createSessionForUser(user.id, meta);
  setSessionCookie(res, session.rawToken, session.expiresAt);
  return user;
}

export async function loginUser(
  input: LoginInput,
  res: Response,
  meta?: { userAgent?: string; ipAddress?: string }
) {
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user) {
    throw Errors.unauthorized('Invalid email or password');
  }

  const valid = await verifyPassword(user.passwordHash, input.password);
  if (!valid) {
    throw Errors.unauthorized('Invalid email or password');
  }

  const session = await createSessionForUser(user.id, meta);
  setSessionCookie(res, session.rawToken, session.expiresAt);

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    campusId: user.campusId,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export async function logoutSession(rawToken: string | undefined, res: Response): Promise<void> {
  if (rawToken) {
    const tokenHash = hashSessionToken(rawToken);
    await prisma.session.deleteMany({ where: { tokenHash } });
  }
  clearSessionCookie(res);
}
