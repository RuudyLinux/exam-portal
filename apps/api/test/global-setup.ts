import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { resolveTestDatabaseUrl } from './helpers/test-database';

/**
 * Brings the disposable test database up to the current schema and seeds the
 * roles, permissions and first admin the suites rely on. Both steps are
 * idempotent, so a reused test database just catches up.
 */
export default function setup(): void {
  if (process.env.RUN_DB_TESTS !== '1') return;
  const url = resolveTestDatabaseUrl(process.env);
  const run = (cmd: string) =>
    execSync(cmd, {
      cwd: resolve(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'inherit',
    });
  run('npx prisma migrate deploy');
  run('npx prisma db seed');
}
