import { Router } from 'express';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { sendSuccess } from '../../lib/response.js';
import { fetchAiHealth } from '../../services/aiClient.js';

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

async function checkAiService() {
  try {
    const health = await fetchAiHealth(Math.min(env.AI_SERVICE_TIMEOUT_MS, 2000));
    return {
      status: 'up' as const,
      activeVersion: health.model_version,
      configuredVersion: env.AI_MODEL_VERSION,
      consistent: health.model_version === env.AI_MODEL_VERSION,
      modelLoaded: health.model_loaded,
    };
  } catch {
    return {
      status: 'down' as const,
      activeVersion: null,
      configuredVersion: env.AI_MODEL_VERSION,
      consistent: false,
      modelLoaded: false,
    };
  }
}

healthRouter.get('/health', async (_req, res) => {
  const [database, aiCheck] = await Promise.all([checkDatabase(), checkAiService()]);
  const status = database === 'up' && aiCheck.status === 'up' ? 'ok' : 'degraded';

  return sendSuccess(res, {
    status,
    service: 'smartfind-backend',
    timestamp: new Date().toISOString(),
    dependencies: {
      database,
      aiService: aiCheck.status,
    },
    aiModel: {
      activeVersion: aiCheck.activeVersion,
      configuredVersion: aiCheck.configuredVersion,
      consistent: aiCheck.consistent,
      modelLoaded: aiCheck.modelLoaded,
    },
  });
});
