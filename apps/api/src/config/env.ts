import { z } from 'zod';

const boolish = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .or(z.boolean());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  SESSION_SECRET: z
    .string()
    .min(64, 'SESSION_SECRET must be at least 64 characters — see .env.example'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),

  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: boolish.default(false),

  SERVER_BIND_IP: z.string().default('0.0.0.0'),
  PUBLIC_HOST: z.string().default('localhost'),
  PUBLIC_PORT: z.coerce.number().int().default(3000),

  UPLOAD_DIR: z.string().default('./uploads'),
  BACKUP_DIR: z.string().default('./backups'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

/**
 * Validates process.env once at boot. A misconfigured server must fail loudly
 * here rather than halfway through an exam.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  cached = parsed.data;
  return cached;
}

/** Test-only. */
export function resetEnvCache(): void {
  cached = null;
}

export { envSchema };
