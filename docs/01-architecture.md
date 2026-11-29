# 01 — System Architecture

Secure Computer-Based Examination & Quiz Management System (LAN-based, three-role).

---

## 1. Recommended Technology Stack (final)

| Layer              | Choice                                                                                    | Why this and not the alternative                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend           | **React 18 + Vite + TypeScript + Tailwind CSS**                                           | Rejected Next.js. SSR/ISR/image-optimization/edge give zero value on an offline LAN box, and a Node SSR runtime is one more thing that can fail mid-exam. Vite produces a static bundle the API server (or nginx) serves directly. |
| State / data       | **TanStack Query** (server state) + **Zustand** (exam-runner local state)                 | Redux is unnecessary overhead; exam runner needs a small, fast, synchronous store for the question palette.                                                                                                                        |
| Backend            | **NestJS 10 + TypeScript**                                                                | Rejected bare Express. A 30-table, permission-gated system needs DI, modules, guards, validation pipes, and a first-class WebSocket gateway. Hand-rolling RBAC middleware in Express is where authorization bugs come from.        |
| ORM / migrations   | **Prisma**                                                                                | Typed client shared with the frontend via `packages/shared`, first-class migration workflow, good transaction API.                                                                                                                 |
| Database           | **PostgreSQL 16**                                                                         | Transactions, partial unique indexes, JSONB for snapshots/audit, array columns for option ordering.                                                                                                                                |
| Realtime           | **Socket.IO** via NestJS gateway                                                          | Auto-reconnect with backoff, room broadcasting, works through flaky lab Wi-Fi.                                                                                                                                                     |
| Auth               | **Server-side sessions in Postgres, httpOnly + SameSite=Strict cookie**                   | Rejected JWT. Exam integrity requires instant revocation (force-submit, kick duplicate session, deactivate account). A stateless token cannot be revoked.                                                                          |
| Password hashing   | **Argon2id** (fallback bcrypt cost 12)                                                    | Current standard.                                                                                                                                                                                                                  |
| PDF / Excel export | **PDFKit** + **ExcelJS** (server-side)                                                    | No external service, works offline.                                                                                                                                                                                                |
| Jobs / scheduling  | **@nestjs/schedule** cron sweeps                                                          | Rejected BullMQ/Redis. Avoids a whole extra service for a single-node lab deployment. Auto-submit is a 15-second sweep over `exam_sessions`.                                                                                       |
| Secure browser     | **Safe Exam Browser (SEB) 3.x** with server-side Config Key / Browser Exam Key validation | See `04-security.md`.                                                                                                                                                                                                              |
| Packaging          | **Docker Compose** (postgres, api, nginx) + pnpm workspace monorepo                       | One `docker compose up` on the invigilator machine.                                                                                                                                                                                |

**Everything is vendored.** No CDN scripts, no Google Fonts, no external avatars, no telemetry. The lab has no internet; any remote asset is a blank page on exam day.

---

## 2. System Architecture

```
                         EXAMINATION SERVER  (one lab PC / small server)
 ┌──────────────────────────────────────────────────────────────────────────┐
 │  Docker Compose network                                                  │
 │                                                                          │
 │   ┌───────────────┐    ┌──────────────────────────────┐   ┌───────────┐  │
 │   │  nginx :3000  │    │   NestJS API  :4000          │   │ Postgres  │  │
 │   │               │    │                              │   │  :5432    │  │
 │   │ - serves SPA  │───▶│  REST  /api/v1/*             │──▶│           │  │
 │   │   static      │    │  WS    /socket.io            │   │ volume:   │  │
 │   │ - proxy /api  │    │                              │   │ pgdata    │  │
 │   │ - proxy /ws   │    │  Guards: Session → Role →    │   └───────────┘  │
 │   │ - serves      │    │          Permission → SEB    │         ▲        │
 │   │   question    │    │                              │         │        │
 │   │   images      │    │  Cron: auto-submit sweep,    │   ┌───────────┐  │
 │   └───────────────┘    │        backup, rank recalc   │   │ backups/  │  │
 │          ▲             └──────────────────────────────┘   │ uploads/  │  │
 │          │                                                └───────────┘  │
 └──────────┼───────────────────────────────────────────────────────────────┘
            │  LAN  192.168.1.0/24   (Ethernet preferred, Wi-Fi supported)
            │
   ┌────────┴─────────┬──────────────────┬──────────────────┐
   │                  │                  │                  │
┌──────────┐    ┌──────────┐       ┌──────────┐      ┌──────────────┐
│ Student  │    │ Student  │  ...  │ Student  │      │ Invigilator  │
│ PC #1    │    │ PC #2    │       │ PC #n    │      │ (Staff) PC   │
│          │    │          │       │          │      │              │
│ Safe Exam│    │ Safe Exam│       │ Safe Exam│      │ normal       │
│ Browser  │    │ Browser  │       │ Browser  │      │ browser      │
│ kiosk    │    │ kiosk    │       │ kiosk    │      │ monitoring   │
└──────────┘    └──────────┘       └──────────┘      └──────────────┘
   http://192.168.1.100:3000/exam       http://192.168.1.100:3000/staff
```

### Request path and guard chain

Every API request passes the same ordered chain. Frontend route guards are UX only; they are never the authorization boundary.

```
HTTP request
   │
   ├─ 1. ThrottlerGuard          rate limit (login: 5/min/IP, answers: 30/min/session)
   ├─ 2. SessionGuard            cookie → sessions table → user; rejects if user.status != active
   ├─ 3. RolesGuard              @Roles('ADMIN'|'STAFF'|'STUDENT')
   ├─ 4. PermissionsGuard        @RequirePermission('exam.create')  (role_permissions ∪ user_permissions)
   ├─ 5. ScopeGuard              STAFF: does this batch/subject/exam belong to their assignments?
   │                             STUDENT: is this session_id theirs and in_progress?
   ├─ 6. SebGuard                exam routes with require_seb: validate X-SafeExamBrowser-* hashes
   │
   ├─ ValidationPipe (zod/class-validator on every DTO)
   ├─ Controller → Service → Prisma (transaction where multi-table)
   ├─ SerializeInterceptor       strips is_correct / explanation unless release rules satisfied
   └─ AuditInterceptor           writes audit_logs for every mutating call
```

---

## 3. LAN & Server Architecture

### Addressing

- The server machine gets a **static IPv4 lease** (DHCP reservation on the lab router, or a static IP) — e.g. `192.168.1.100`. A changing IP on exam morning is the single most common cause of a failed lab deployment.
- Students reach `http://192.168.1.100:3000`. The admin "Network" screen shows every detected interface + the exact URL and a QR/printable card for the invigilator.
- Optional: run `dnsmasq` on the server so `http://exam.local:3000` also resolves. Nice to have, not required.

### Ports

| Port | Service                     | Exposure                                  |
| ---- | --------------------------- | ----------------------------------------- |
| 3000 | nginx (SPA + reverse proxy) | LAN — the only port students need         |
| 4000 | NestJS API                  | localhost only (docker internal)          |
| 5432 | PostgreSQL                  | docker internal; never bound to `0.0.0.0` |

### HTTP vs HTTPS on LAN

Plain HTTP on the LAN is the default. Self-signed TLS over a bare IP produces an interstitial warning on every student machine — real friction on exam day. SEB can be configured to accept a pinned self-signed certificate, so **HTTPS is offered as an opt-in** (`ENABLE_TLS=true` + cert in `./certs`) and documented, not forced. Document the tradeoff: the LAN is physically controlled, but HTTP means credentials cross the wire in cleartext to anyone sniffing the switch/Wi-Fi.

### Disconnection & reconnection

This is the behaviour that decides whether the system is trusted:

1. Answers are written to the **server** on every `Save & Next` (and on a 10s dirty-flush timer). The server is the record.
2. The client also mirrors each answer into `localStorage` keyed by `session_id`. On reconnect it replays any writes the server never acknowledged (idempotent — each write carries `paper_question_id` + a monotonic `revision`).
3. The paper is **materialized at session start** (`exam_paper_questions` rows), never regenerated. Refresh, crash, reboot, or a different PC all return the identical paper in the identical order with the identical option order.
4. The timer is server-authoritative: `GET /exam-session/:id/clock` returns `server_now` and `ends_at`; the client renders a countdown but only _displays_. Time continues running during a disconnect — the student loses the lost minutes, which matches NEET behaviour. (Admin can grant extra time explicitly, which is audited.)
5. Socket disconnect flips the monitoring dashboard entry to `DISCONNECTED` after a 20s missed-heartbeat grace and logs a `NETWORK_DISCONNECT` security event. It does **not** end the exam.

### Capacity

One modern quad-core machine with 8–16 GB RAM and an SSD comfortably handles **300+ concurrent students**. The load is trivial per student (a few writes/minute). The constraints to respect:

- Do not push per-keystroke or per-second socket traffic. Heartbeat every 10s; monitoring dashboard receives **aggregated** room broadcasts every 5s, not per-student events.
- `fsync=on` in Postgres. Never tune it off for speed; a power cut mid-exam must not corrupt the WAL.
- A **UPS on the server machine** is a hard recommendation and should be in the deployment doc.

---

## 4. Monorepo Layout

```
exam-portal/
├─ docker-compose.yml
├─ docker-compose.prod.yml
├─ .env.example
├─ pnpm-workspace.yaml
├─ docs/                          ← this package
├─ apps/
│  ├─ api/
│  └─ web/
├─ packages/
│  └─ shared/                     ← TS types, zod schemas, enums, marking rules
│     └─ src/{types,schemas,constants,scoring}/
└─ tools/
   ├─ seb/                        ← .seb config templates + generator
   ├─ backup/                     ← pg_dump / restore scripts
   └─ loadtest/                   ← k6 script simulating N students
```

### Backend — `apps/api`

```
apps/api/
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts                     ← roles, permissions, first admin
├─ src/
│  ├─ main.ts
│  ├─ app.module.ts
│  ├─ config/                     ← env schema (zod-validated), network config
│  ├─ database/                   ← PrismaService, transaction helper
│  ├─ common/
│  │  ├─ guards/                  ← session, roles, permissions, scope, seb, throttler
│  │  ├─ decorators/              ← @Roles @RequirePermission @CurrentUser @Audit
│  │  ├─ interceptors/            ← audit, serialize (answer-stripping)
│  │  ├─ filters/                 ← http-exception, prisma-exception
│  │  └─ pagination/
│  ├─ modules/
│  │  ├─ auth/                    ← 3 login endpoints, session lifecycle, lockout
│  │  ├─ users/                   ← shared user CRUD
│  │  ├─ rbac/                    ← roles, permissions, staff permission grants
│  │  ├─ academics/               ← classes, batches, subjects, chapters, topics
│  │  ├─ students/                ← profiles, CSV import, ID generation
│  │  ├─ staff/                   ← profiles, subject/batch assignments
│  │  ├─ questions/               ← CRUD, options, media, bulk import, validation
│  │  ├─ exams/                   ← CRUD, blueprint rules, assignment, publish
│  │  ├─ paper-generation/        ← seeded randomizer, blueprint solver
│  │  ├─ exam-session/            ← start, fetch paper, save answer, submit, clock
│  │  ├─ evaluation/              ← scoring engine (pure fns from shared/scoring)
│  │  ├─ results/                 ← results, ranks, release control
│  │  ├─ analytics/               ← student + exam analytics aggregations
│  │  ├─ monitoring/              ← Socket.IO gateway, live roster, force-submit
│  │  ├─ security-events/         ← ingest + review workflow
│  │  ├─ audit/
│  │  ├─ reports/                 ← PDF / Excel / CSV generation
│  │  ├─ seb/                     ← .seb config build, key validation
│  │  └─ system/                  ← network info, health, settings, backups
│  └─ jobs/
│     ├─ auto-submit.job.ts       ← every 15s
│     ├─ rank-recalc.job.ts
│     └─ backup.job.ts            ← nightly + pre-exam
└─ test/
   ├─ unit/                       ← scoring, randomizer (property-based)
   ├─ integration/                ← guards, RBAC matrix, session rules
   └─ e2e/                        ← full exam lifecycle
```

### Frontend — `apps/web`

```
apps/web/
├─ public/fonts/                  ← self-hosted Inter + a math font. No CDN.
├─ src/
│  ├─ main.tsx
│  ├─ router.tsx                  ← 4 route trees: /admin /staff /student /exam
│  ├─ lib/
│  │  ├─ api.ts                   ← typed client over packages/shared
│  │  ├─ socket.ts
│  │  └─ offline-buffer.ts        ← localStorage answer replay
│  ├─ components/ui/              ← design-system primitives on Radix (Button, DataTable,
│  │                                Dialog, Drawer, Tabs, Menu, Toast, StatusPill…)
│  ├─ layouts/
│  │  ├─ AppShell.tsx             ← one shell for admin/staff/student: grouped sidebar,
│  │  │                             top bar, Ctrl+K palette, phone drawer / tab bar
│  │  └─ nav.ts                   ← per-portal nav groups, permission-filtered
│  │                               (the exam runner deliberately does NOT use the shell)
│  ├─ features/
│  │  ├─ auth/                    ← three separate, separately chunked login portals;
│  │  │                             none links to or names another (portals.ts)
│  │  ├─ exams/hub/               ← one page per exam, tabbed: overview, questions,
│  │  │                             settings, SEB, monitor, results, analytics
│  │  ├─ admin/{dashboard,users,students,staff,questions,exams,monitoring,
│  │  │         results,analytics,security,system}/
│  │  ├─ staff/{dashboard,questions,exams,monitoring,results,reports}/
│  │  ├─ student/{dashboard,profile,exams,results}/
│  │  └─ exam-runner/             ← lazy-loaded chunk, own CSS scope
│  │     ├─ ExamRunner.tsx
│  │     ├─ QuestionPane.tsx
│  │     ├─ OptionList.tsx
│  │     ├─ QuestionPalette.tsx
│  │     ├─ ExamTimer.tsx
│  │     ├─ SubmitDialog.tsx
│  │     ├─ InstructionsScreen.tsx
│  │     └─ hooks/{useExamClock,useAnswerSync,useProctorSignals}.ts
│  ├─ hooks/
│  ├─ stores/
│  └─ styles/
```

The exam runner is a **separately code-split route tree with its own layout and its own Tailwind theme tokens**. It shares only the low-level primitives. This is what keeps it from drifting into looking like the admin panel.

---

## 5. Deployment

```yaml
# docker-compose.yml  (shape, not final)
services:
  db:
    image: postgres:16-alpine
    environment: [POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD]
    volumes: [pgdata:/var/lib/postgresql/data, ./backups:/backups]
    healthcheck: pg_isready
    # no ports: — not reachable from the LAN

  api:
    build: ./apps/api
    depends_on: { db: { condition: service_healthy } }
    environment: [DATABASE_URL, SESSION_SECRET, NODE_ENV, SERVER_BIND_IP]
    volumes: [./uploads:/app/uploads, ./backups:/backups]
    # no ports: — only nginx talks to it

  web:
    image: nginx:alpine
    ports: ['3000:80']
    volumes:
      [./apps/web/dist:/usr/share/nginx/html:ro, ./nginx.conf:/etc/nginx/conf.d/default.conf:ro]
    depends_on: [api]
volumes: { pgdata }
```

Install flow on the lab server: install Docker Desktop (Windows) or Docker Engine (Linux) → copy the release folder → set `.env` → `docker compose up -d` → `pnpm db:migrate && pnpm db:seed` → log in as the seeded admin and immediately change the password (forced by `must_change_password`).

---

## 6. Technical Limitations — read before approving

These are real and should shape expectations, not be discovered in Phase 7.

1. **No browser-based system can prevent cheating.** It can only raise cost and record evidence. Phones, smartwatches, printed notes, and the student next door are outside software's reach. The system must never _claim_ otherwise in its UI or its reports.
2. **SEB runs on Windows, macOS, and iOS — not Linux.** If the lab is Linux, there is no SEB. The fallback (fullscreen API + visibility/blur detection) is _detection_, not _prevention_, and is trivially bypassed. Confirm the lab OS before Phase 6.
3. **SEB only has teeth if the server validates its keys.** Pointing SEB at a URL proves nothing — a normal Chrome can open the same URL. The server must require and verify the `X-SafeExamBrowser-ConfigKeyHash` / `RequestHash` headers. Without that step, SEB is decoration. Planned in Phase 6, detailed in `04-security.md`.
4. **Single server = single point of failure.** Mitigations: UPS, pre-exam `pg_dump`, server-side answer persistence, client localStorage replay. Full HA (replica + failover) is out of scope for a lab deployment and would add more operational risk than it removes.
5. **HTTP on LAN sends credentials in cleartext.** Accepted default; HTTPS documented as opt-in. Decide explicitly.
6. **Multi-correct MCQ scoring needs a stated policy** (all-or-nothing vs. NEET-2016-style partial credit). I will implement all-or-nothing as the default with partial credit as a per-exam flag; confirm which your institution uses.
7. **Clock drift on student machines is irrelevant but must be visibly so** — the UI shows a server-synced timer and reconciles drift every heartbeat, otherwise students will report "my timer jumped" and invigilators will not know whether to trust it.
8. **Offline means offline**: no password-reset emails, no OTP. Password reset is an admin-initiated action that prints/displays a temporary password. Plan for it rather than discovering it at go-live.
9. **Bulk question import with images** needs a defined package format (a ZIP with `questions.csv` + `images/`), not loose files. Specified in Phase 3.
10. **Question edits must not change already-generated papers.** Handled by snapshotting marks + body into `exam_paper_questions` at generation time (see `02-database.md`). This is a correctness requirement, not an optimization.

```

```
