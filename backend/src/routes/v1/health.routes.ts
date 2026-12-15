import { Router } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { sendSuccess } from '../../lib/response.js';

export const healthRouter = Router();

async function checkDatabase(): Promise<'up' | 'down' | 'unconfigured'> {
  if (!env.DATABASE_URL) {
    return 'unconfigured';
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch {
    return 'down';
  }
}

async function checkAiService(): Promise<'up' | 'down'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(env.AI_SERVICE_TIMEOUT_MS, 2000));
  try {
    const response = await fetch(`${env.AI_SERVICE_URL}/health`, {
      signal: controller.signal,
    });
    return response.ok ? 'up' : 'down';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

healthRouter.get('/health', async (_req, res) => {
  const [database, aiService] = await Promise.all([checkDatabase(), checkAiService()]);
  const status = database === 'up' && aiService === 'up' ? 'ok' : 'degraded';

  return sendSuccess(res, {
    status,
    service: 'smartfind-backend',
    timestamp: new Date().toISOString(),
    dependencies: {
      database,
      aiService,
    },
  });
});

