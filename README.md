# Exam Portal

Secure, LAN-based Computer-Based Examination & Quiz Management System. Three roles
(Admin / Staff / Student), centralized question bank, per-student randomized papers,
NEET-style exam interface, Safe Exam Browser enforcement, live monitoring, automatic
evaluation.

**Status: Phase 0 complete — foundation scaffolded.** No feature code yet; every route
is a placeholder. See [docs/05-roadmap.md](docs/05-roadmap.md) for what lands when.

## Documents

| Doc                                                              | Contents                                                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [docs/01-architecture.md](docs/01-architecture.md)               | Technology stack and rationale, system diagram, guard chain, LAN/server architecture, folder structures, deployment, technical limitations |
| [docs/02-database.md](docs/02-database.md)                       | ER diagram, full PostgreSQL schema, transaction boundaries, randomization algorithm, scoring rules, backup strategy                        |
| [docs/03-permissions-and-api.md](docs/03-permissions-and-api.md) | Three-role permission matrix, hard invariants, complete REST + WebSocket API plan, error contract                                          |
| [docs/04-security.md](docs/04-security.md)                       | Safe Exam Browser integration, browser monitoring, protocol/session security, threat model, pre-exam checklist                             |
| [docs/05-roadmap.md](docs/05-roadmap.md)                         | Nine phases with completion gates, sequencing rules, open decisions                                                                        |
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
packages/shared Enums, permission catalog, zod schemas, scoring (Phase 3)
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
