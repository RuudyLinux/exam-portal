# Testing

## Three databases, never mixed

| Database      | Used by                     | Data                                          |
| ------------- | --------------------------- | --------------------------------------------- |
| `exam_portal` | `pnpm dev`, manual testing  | Development data. Never real students.        |
| `exam_test`   | Integration tests only      | Disposable. Tests create and leave rows here. |
| production    | The deployed server         | Real data. No tests, no seeds beyond admin.   |

Integration tests write rows into tables that are append-only by design
(`audit_logs`, `response_events`, `security_events`, `exam_submissions`). Rows
there cannot be deleted afterwards, so the tests must never touch a database
that matters.

## Commands

```bash
pnpm verify                            # format, lint, typecheck, unit tests
pnpm --filter @exam/api test           # API unit tests; integration suites skip
pnpm test:e2e                          # Playwright smoke tests
```

### Integration tests

One-time setup, as the PostgreSQL superuser:

```bash
psql -U postgres -h localhost -f scripts/create-test-db.sql
```

Then set `TEST_DATABASE_URL` in `.env` (see `.env.example`) and run:

```bash
set -a; . ./.env; set +a
RUN_DB_TESTS=1 pnpm --filter @exam/api test
```

The run first applies migrations and seeds roles, permissions and the first
admin into `exam_test`. It refuses to start when `TEST_DATABASE_URL` is
missing, names a database without `test` in it, or is the same database as
`DATABASE_URL`. Integration suites never read `DATABASE_URL` directly: the test
config overwrites it with the test URL inside the test workers.

To start the test database from scratch, drop and recreate it (as superuser):

```bash
psql -U postgres -h localhost -c "DROP DATABASE exam_test"
psql -U postgres -h localhost -f scripts/create-test-db.sql
```

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request: format, lint,
typecheck, unit tests, the full database integration suite against a fresh
PostgreSQL service container, and the production build.
