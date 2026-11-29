# Hardening report (Phase 9)

What was tested, what was found, and what could not be tested from a development machine.

## 1. Penetration pass against the threat table

Every row of the threat table in `docs/04-security.md` section 5 maps to an automated test that runs against the
real application and a real PostgreSQL.

| Attack                                 | Test                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Open the exam in Chrome instead of SEB | `seb.integration.test.ts`                                                                                                                        |
| Edit the `.seb` file                   | `seb.integration.test.ts` (key mismatch)                                                                                                         |
| Patched SEB binary                     | `seb.integration.test.ts` (Browser Exam Key)                                                                                                     |
| Copy the session cookie into Chrome    | `seb.integration.test.ts` (headers absent)                                                                                                       |
| Call the API with curl                 | `security.integration.test.ts` (no CSRF token, wrong token, forged cookie) and `permission-matrix.integration.test.ts` (every route, every role) |
| Two students share one login           | `monitoring.integration.test.ts`, `exam-session.integration.test.ts`                                                                             |
| Freeze or edit the client clock        | `exam-session.integration.test.ts` (server clock, expiry sweep)                                                                                  |
| POST a higher score                    | `security.integration.test.ts` (adjust, release, re-evaluate, key override all 403 for a student)                                                |
| Read the answer key from the network   | `exam-session.integration.test.ts` (no key in start or paper)                                                                                    |
| Guess another student's session id     | `security.integration.test.ts` and `exam-session.integration.test.ts`                                                                            |
| Refresh to reroll the paper            | `exam-session.integration.test.ts`, `resilience.integration.test.ts` (resume after restart)                                                      |
| Submit after the window closes         | `exam-session.integration.test.ts`                                                                                                               |
| Replay an old answer write             | `exam-session.integration.test.ts`, `resilience.integration.test.ts` (24 simultaneous writers: exactly one applies)                              |
| Tamper with the audit trail            | `security.integration.test.ts` (UPDATE, DELETE and TRUNCATE refused on all four evidence tables)                                                 |
| Enumerate usernames at login           | `security.integration.test.ts` (identical answer, comparable timing, per-address limit, lockout)                                                 |
| Pull the power mid-exam                | `resilience.integration.test.ts` (application restart), section 4 below (database)                                                               |
| Phone under the desk                   | Nothing. Invigilation.                                                                                                                           |

Also covered beyond the table: SQL metacharacters in every search box, non-numeric and traversal-shaped ids on
every id route, oversized and malformed bodies, error bodies that must not contain stacks or SQL, security
headers, CORS preflight from a foreign origin, cookie flags, logout, and a session dying when its account is
suspended.

### Found and fixed during the pass

1. **Oversized request bodies returned 500.** The exception filter treated the body parser's 413 as an
   internal error. It now returns 413 (and 400 for unparseable JSON) with a plain message.
2. **`security_events` could be rewritten by the application role.** Only DELETE and TRUNCATE had been
   revoked, because the review workflow needs to write to the row. The role could still change `type`,
   `severity`, `details` and timestamps. Migration `20260305000000_security_events_review_only` narrows UPDATE to
   the four review columns. Evidence cannot be edited; reviews still work.
3. **`@Audit` was ignored on GET routes**, so file downloads (backups and report exports) left no audit
   record. The interceptor now audits any route that carries an explicit `@Audit`.

### Residual risks, accepted and documented

- **Lockout can be used against a student.** Five wrong passwords lock an account for 15 minutes, and the
  lock message differs from the unknown-user message, so it also confirms that an account exists. Per-address
  throttling (5 sign-ins a minute) limits how fast this can be done, and an administrator's password reset
  clears a lock. A student already signed in is not affected. Within a lab, an invigilator who sees a student
  locked out should reset their password.
- **Sign-in is limited per address.** Students behind one NAT address share five attempts a minute. Lab
  machines normally have their own addresses; if a lab is NATed, raise `LOGIN_THROTTLE` in
  `auth.controller.ts` before the exam.
- **`/uploads` is served by nginx without authentication.** Question images are not secret in themselves, but
  anyone on the network who knows or guesses a file name can fetch it. Do not put anything else in that
  directory.
- **PDF export prints non-Latin names as `?`.** Use Excel or CSV for those.

## 2. Race and concurrency tests

`resilience.integration.test.ts`:

- 24 simultaneous writes to one answer at the same revision: exactly one `applied`, one evidence row.
- 12 increasing revisions sent at once: the highest wins whatever the arrival order.
- 12 simultaneous submits: one result row.
- Student submit, invigilator force-submit and two expiry sweeps at once: one result row, no 5xx.

## 3. Load test, 300 students

`load.integration.test.ts` (`RUN_DB_TESTS=1 RUN_LOAD_TEST=1`). Each of 300 students starts, fetches the paper,
answers in batches with a revision, sends heartbeats and submits. Afterwards it checks no request failed, one
result per sitting, and every score equals what that student answered.

Measured on a development laptop running the server, PostgreSQL and 300 clients together, with at most 100
requests in flight (a browser or proxy never opens 300 sockets at once):

| Route        | Requests | p50          | p95          | max          |
| ------------ | -------- | ------------ | ------------ | ------------ |
| start        | 300      | about 500 ms | about 750 ms | about 850 ms |
| paper        | 300      | about 245 ms | about 430 ms | about 510 ms |
| save (batch) | 1063     | about 290 ms | about 370 ms | about 560 ms |
| heartbeat    | 763      | about 215 ms | about 345 ms | about 425 ms |
| submit       | 300      | about 315 ms | about 415 ms | about 450 ms |

All 300 finished in about 8 seconds with zero errors. These are the cost of everything sharing one machine, so
they are a conservative floor, not a promise about the lab server. `scripts/load/exam-load.k6.js` runs the same
flow from separate client machines against a deployed server. It was written but **not run** (k6 was not
available); expect to adjust it on first use.

Finding while writing it: 300 simultaneous socket opens from the same machine were refused (an accept-queue
overflow on Windows loopback). Real clients do not do this, and a proxy normally reuses upstream connections.
`nginx.conf` now keeps up to 64 idle upstream connections to the API (`keepalive 64`), so a lab pressing Start
together does not open a fresh API socket per request.

### Re-run 2026-11-30: 100 to 1,200 students

Same test, same laptop, against a fresh separate test database (PostgreSQL 18, non-superuser app role). Zero
failed requests and every score correct in every run. p95 per route, in ms:

| Students | In flight | Total time | start | paper | save | heartbeat | submit |
| -------- | --------- | ---------- | ----- | ----- | ---- | --------- | ------ |
| 100      | 100       | 3.0 s      | 1056  | 519   | 427  | 331       | 389    |
| 300      | 100       | 8.0 s      | 739   | 436   | 353  | 340       | 389    |
| 600      | 100       | 15.4 s     | 662   | 374   | 346  | 310       | 385    |
| 1,200    | 100       | 30.3 s     | 583   | 291   | 357  | 273       | 384    |
| 600      | 200       | 15.8 s     | 1372  | 900   | 716  | 721       | 790    |

What it means:

- Total time grows in proportion to students while latency stays flat: the server sustains roughly 380
  requests per second on this laptop, with the clients, API and database all sharing it.
- Doubling requests in flight (last row) did not finish sooner; it doubled latency. That is saturation:
  extra requests queue. Saves still stayed under 1 s at p95.
- A sitting student sends a heartbeat every 10 s plus batched saves, very roughly 0.2 to 0.3 requests per
  second. At 380 requests per second that is on the order of 1,000+ students answering at once, on a laptop.
  This is an estimate, not a measurement of lab hardware.
- The real risk is the start burst, when everyone presses Start in the same few seconds (start is the
  slowest route). Staggering entry by lab, or the k6 run's random 0 to 20 s spread, keeps it well inside
  the limits above.
- Lab size is not fixed, so before the largest sitting run the k6 script on the real server at that size
  (section 5).

## 4. Power loss and restore drill

**Application level (automated):** the process is stopped mid-exam and a new one started on the same database.
Sessions resume with the same paper, every saved answer, and a clock that kept running; the exam is then
submitted normally.

**Database level (rehearse by hand on the real server, about 15 minutes):**

1. Start a mock exam with a few test students answering.
2. Pull the server's power, or `kill -9` the PostgreSQL process. Do not shut down cleanly.
3. Power on. PostgreSQL replays its write-ahead log on start. Check `docker compose logs db` (or the service
   log) for "database system was not properly shut down; automatic recovery in progress", then
   "database system is ready".
4. Students sign in again. They should land on the same paper with their answers. Anything saved is on disk,
   because every answer save is committed before the server replies.
5. Run the restore drill from `docs/deployment.md` section 6 onto a second machine from the last backup, and
   open the application there.

A UPS gives the server time to shut down cleanly; it is not a substitute for this drill.

## 5. Load test setup, in brief

Run it against a dedicated load database on the lab server (for example `exam_loadtest`; the name must
contain `test`), never production. Point the deployed API at that database, then from a checkout with the
same `SESSION_SECRET`:

```bash
TEST_DATABASE_URL=postgresql://exam_app:...@<server>:5432/exam_loadtest \nRUN_DB_TESTS=1 PREPARE_K6=1 LOAD_STUDENTS=<lab size> \n  pnpm --filter @exam/api exec vitest run test/k6-prepare.integration.test.ts
```

It creates the students, a published exam they are all assigned to, and one signed session each, writes
`scripts/load/sessions.json` (gitignored: it holds live session cookies) and prints `EXAM_ID`. Then run k6
from one or more client machines:

```bash
k6 run -e BASE=http://<server>:3000 -e EXAM_ID=<id> -e VUS=<lab size> scripts/load/exam-load.k6.js
```

Drop the load database afterwards. Sessions are minted directly, so sign-in limits are never weakened.

## 6. What this repository cannot verify

These need real hardware and people, and have **not** been done:

- A real Safe Exam Browser on lab machines, with the exact Config Key and Browser Exam Key from SEB's tools.
- The Docker images and compose files (never built here).
- The k6 run on separate machines.
- Pulling the power on the real server.
- A dry-run mock exam with at least 30 real students on lab computers. The roadmap's final gate is exactly
  this, and it is yours to run; section 6 of `docs/04-security.md` is the checklist for the day.
