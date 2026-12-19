import type { UserRole } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { hashSessionToken } from '../lib/crypto.js';
import { Errors } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  campusId: string | null;
  role: UserRole;
  createdAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      sessionId?: string;
    }
  }
}

export async function attachAuthContext(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const token = req.cookies?.[env.SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') {
    next();
    return;
  }

  try {
    const tokenHash = hashSessionToken(token);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            campusId: true,
            role: true,
            createdAt: true,
          },
        },
      },
    });

    if (session && session.expiresAt > new Date()) {
      req.user = session.user;
      req.sessionId = session.id;
    }
  } catch {
    // Allow unauthenticated routes to proceed even if session lookup fails cleanly
  }

  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw Errors.unauthorized('Authentication required');
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw Errors.unauthorized('Authentication required');
    }
    if (!roles.includes(req.user.role)) {
      throw Errors.forbidden('Insufficient permissions');
    }
    next();
  };
}
