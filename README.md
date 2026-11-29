# Exam Portal

Secure, LAN-based Computer-Based Examination & Quiz Management System. Three roles
(Admin / Staff / Student), centralized question bank, per-student randomized papers,
NEET-style exam interface, Safe Exam Browser enforcement, live monitoring, automatic
evaluation.

**Version 1.0.0.** Feature complete and tested; see [CHANGELOG.md](CHANGELOG.md).

## Features

- **Separate portals** for students, staff and administrators. None links to or mentions another.
- **People and academics**: classes, batches, subjects and chapters; staff scoped to their subjects and
  batches; CSV student import.
- **Question bank**: single and multiple correct answers, difficulty, images, explanations, approval,
  bulk ZIP import.
- **Examinations**: five exam types, blueprints by subject and chapter, a randomised paper per student,
  negative marking, scheduling windows, and result release rules.
- **Publication control**: staff submit, and only an administrator publishes the exact submitted
  version, returns it with feedback or rejects it, with full version history. An optional rule requires a
  second administrator to publish exams an administrator prepared.
- **Exam runner**: answers saved continuously; a server-side timer; resume after a crash or network loss;
  automatic submission.
- **Safe Exam Browser** enforcement, with generated `.seb` configuration.
- **Live monitoring** and security events.
- **Results and analytics**, with PDF, Excel and CSV exports.
- **Operations**: verified backups (manual, nightly and before each exam), a typed-confirmation restore
  with an automatic safety backup, health and network checks, and an append-only audit log.

## Documents

| Doc                                                              | Contents                                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [docs/user-guide.md](docs/user-guide.md)                         | How administrators, staff and students use the system                                                                                      |
| [docs/deployment.md](docs/deployment.md)                         | Installing on the exam server, network, Safe Exam Browser, backups, exam-day checklist, troubleshooting                                    |
| [docs/testing.md](docs/testing.md)                               | Test suites, the separate test database, continuous integration                                                                            |
| [docs/01-architecture.md](docs/01-architecture.md)               | Technology stack and rationale, system diagram, guard chain, LAN/server architecture, folder structures, deployment, technical limitations |
| [docs/02-database.md](docs/02-database.md)                       | ER diagram, full PostgreSQL schema, transaction boundaries, randomization algorithm, scoring rules, backup strategy                        |
| [docs/03-permissions-and-api.md](docs/03-permissions-and-api.md) | Three-role permission matrix, hard invariants, complete REST + WebSocket API plan, error contract                                          |
| [docs/04-security.md](docs/04-security.md)                       | Safe Exam Browser integration, browser monitoring, protocol/session security, threat model, pre-exam checklist                             |
| [docs/05-roadmap.md](docs/05-roadmap.md)                         | The phased plan the system was built to (historical)                                                                                       |
| [docs/analytics.md](docs/analytics.md)                           | Definitions and hand-runnable SQL for every analytics figure; how background exports work                                                  |
| [docs/06-hardening.md](docs/06-hardening.md)                     | Penetration pass, race and load test results, power-loss drill, residual risks, what real hardware must still verify                       |

## Stack

React 18 + Vite + TypeScript + Tailwind v4 · NestJS 11 · PostgreSQL 16 + Prisma ·
Socket.IO · server-side sessions · Safe Exam Browser · Docker Compose.

Fully offline-capable: no CDN, no external services, no internet dependency after
installation.

## Layout

```
apps/api        NestJS API — guards, Prisma, modules, jobs
apps/web        React SPA — admin/staff/student shells + the exam runner
packages/shared Enums, permission catalog, zod schemas, scoring
docs/           Architecture and operations documentation
```

## Quick start (development)

Requires Node 22+, pnpm 10+, and PostgreSQL 16 (via Docker or installed locally).

```bash
pnpm install
cp .env.example .env          # then edit DATABASE_URL and SESSION_SECRET

docker compose up -d db       # or point DATABASE_URL at your own Postgres
pnpm db:deploy                # apply migrations
pnpm db:seed                  # roles, permissions, first admin

pnpm dev                      # API on :4000, web on :5173
```

The seeded admin must change its password on first login.

## Full deployment (lab server)

```bash
cp .env.example .env          # set POSTGRES_PASSWORD, SESSION_SECRET, PUBLIC_HOST
pnpm install && pnpm build
docker compose up -d
```

Students then reach the portal at `http://<server-ip>:3000`. Migrations are applied
automatically on API start.

## Checks

```bash
pnpm verify        # format + lint + typecheck + unit tests
pnpm test          # unit tests only
pnpm test:e2e      # Playwright smoke tests
```

Database integration tests run against a separate `exam_test` database, never the development one. See [docs/testing.md](docs/testing.md).

`pnpm verify` is the gate every phase must pass before it is considered done.
