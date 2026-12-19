import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  SESSION_COOKIE_NAME: z.string().default('smartfind_sid'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  SESSION_SECRET: z.string().min(16).default('dev-session-secret-change-in-production'),
  DATABASE_URL: z.string().optional(),
  AI_SERVICE_URL: z.string().url().default('http://localhost:8001'),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  AI_BEST_EFFORT_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
  AI_MODEL_VERSION: z.string().trim().min(1).default('all-MiniLM-L6-v2'),
  AI_STRICT_MODEL_VERSION: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default('smartfind-item-images'),
  MATCH_WEIGHT_SEMANTIC: z.coerce.number().min(0).max(1).default(0.65),
  MATCH_WEIGHT_CATEGORY: z.coerce.number().min(0).max(1).default(0.2),
  MATCH_WEIGHT_LOCATION: z.coerce.number().min(0).max(1).default(0.1),
  MATCH_WEIGHT_DATE: z.coerce.number().min(0).max(1).default(0.05),
  MATCH_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.25),
  MATCH_NOTIFY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.45),
  MATCH_MAX_DATE_INVERSION_HOURS: z.coerce.number().min(0).default(24),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
