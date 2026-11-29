import { describe, expect, it } from 'vitest';
import { resolveTestDatabaseUrl } from './helpers/test-database';

const DEV = 'postgresql://exam_app:pw@localhost:5432/exam_portal?schema=public';

describe('resolveTestDatabaseUrl', () => {
  it('returns a separate test database', () => {
    const url = 'postgresql://exam_app:pw@localhost:5432/exam_test?schema=public';
    expect(resolveTestDatabaseUrl({ DATABASE_URL: DEV, TEST_DATABASE_URL: url })).toBe(url);
  });

  it('refuses to run without TEST_DATABASE_URL, even when DATABASE_URL is set', () => {
    expect(() => resolveTestDatabaseUrl({ DATABASE_URL: DEV })).toThrow(/TEST_DATABASE_URL/);
  });

  it('refuses a database whose name does not say test', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/exam_portal_copy',
      }),
    ).toThrow(/must contain "test"/);
  });

  it('refuses the development database itself', () => {
    const same = 'postgresql://other:pw@LOCALHOST/test_portal';
    expect(() =>
      resolveTestDatabaseUrl({
        DATABASE_URL: 'postgresql://exam_app:pw@localhost:5432/test_portal',
        TEST_DATABASE_URL: same,
      }),
    ).toThrow(/same database/);
  });

  it('rejects a malformed URL', () => {
    expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'not a url' })).toThrow(/valid URL/);
  });
});
