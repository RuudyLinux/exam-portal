/**
 * Integration tests write, lock and append-only-log real rows. They must never
 * run against the development or production database, so the URL they use is
 * a separate TEST_DATABASE_URL, checked here before anything connects.
 */
export function resolveTestDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const raw = env.TEST_DATABASE_URL;
  if (!raw) {
    throw new Error(
      'RUN_DB_TESTS=1 needs TEST_DATABASE_URL: a separate, disposable database ' +
        '(see docs/testing.md). Integration tests never use DATABASE_URL.',
    );
  }

  const test = parse(raw, 'TEST_DATABASE_URL');
  if (!/test/i.test(test.db)) {
    throw new Error(
      `TEST_DATABASE_URL points at database "${test.db}". Its name must contain "test", ` +
        'so a typo cannot aim the suite at real data.',
    );
  }

  if (env.DATABASE_URL) {
    const dev = parse(env.DATABASE_URL, 'DATABASE_URL');
    if (dev.host === test.host && dev.port === test.port && dev.db === test.db) {
      throw new Error(
        'TEST_DATABASE_URL is the same database as DATABASE_URL. Use a separate one.',
      );
    }
  }
  return raw;
}

function parse(url: string, name: string): { host: string; port: string; db: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`${name} is not a valid URL.`);
  }
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!db) throw new Error(`${name} has no database name.`);
  return { host: u.hostname.toLowerCase(), port: u.port || '5432', db };
}
