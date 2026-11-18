import { describe, it, expect, beforeEach } from 'vitest';
import { envSchema, loadEnv, resetEnvCache } from './env';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  SESSION_SECRET: 'x'.repeat(64),
};

describe('env validation', () => {
  beforeEach(() => resetEnvCache());

  it('accepts a minimal valid environment and applies defaults', () => {
    const env = loadEnv(valid as NodeJS.ProcessEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.SESSION_TTL_HOURS).toBe(12);
    expect(env.COOKIE_SECURE).toBe(false);
  });

  it('rejects a short SESSION_SECRET — a weak secret forges sessions', () => {
    const result = envSchema.safeParse({ ...valid, SESSION_SECRET: 'tooshort' });
    expect(result.success).toBe(false);
  });

  it('rejects a missing DATABASE_URL rather than booting half-configured', () => {
    expect(() => loadEnv({ SESSION_SECRET: 'x'.repeat(64) } as NodeJS.ProcessEnv)).toThrow(
      /DATABASE_URL/,
    );
  });

  it('coerces COOKIE_SECURE from its string form', () => {
    expect(envSchema.parse({ ...valid, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
    expect(envSchema.parse({ ...valid, COOKIE_SECURE: '0' }).COOKIE_SECURE).toBe(false);
  });

  it('rejects an out-of-range port', () => {
    expect(envSchema.safeParse({ ...valid, API_PORT: '99999' }).success).toBe(false);
  });
});
