# 05 — Phased Development Roadmap

Nine phases. Each has an explicit **Done when** — a demonstrable condition, not a feeling. No phase starts before the previous one's gate is met, because every later phase depends on the earlier one being actually correct (a wrong paper-generation design is invisible until results are disputed).

Estimates assume one focused developer. They are ranges, not commitments.

---

## Phase 0 — Foundation · ~2–3 days

Monorepo, Docker Compose, Postgres, Prisma schema + first migration, NestJS skeleton with the guard chain stubbed, Vite + Tailwind + design tokens, shared package, ESLint/Prettier, Vitest + Playwright wired, seed script (roles, permissions, first admin).

**Done when:** `docker compose up` on a clean machine gives a running API, a served SPA, a migrated database, and a passing (empty) test suite.

---

## Phase 1 — Auth, RBAC, user management · ~1 week

Three login screens. Session auth, Argon2id, lockout, forced password change. Full guard chain live: Session → Roles → Permissions → Scope. Permission seeding. Admin screens for staff/students/classes/batches/subjects. Staff permission grant UI. Student CSV import with dry-run validation. Three dashboard shells. Audit interceptor.

**Done when:** the permission matrix in `03-permissions-and-api.md` is an executable test suite — every ✘ cell is a test asserting 403 against the live API, not just a hidden menu item. This is the phase where authorization is either right or quietly wrong forever.

---

## Phase 2 — Question bank · ~1 week

Question CRUD with markdown + KaTeX rendering (vendored), image upload with re-encoding, options editor with validation trigger, subject/chapter/topic management, full-text + faceted search, duplicate, approve workflow, bulk ZIP import (`questions.csv` + `images/`) with per-row error reporting, bank statistics endpoint.

**Done when:** 500 questions import from a ZIP in one pass, every validation rule rejects its bad case with a row-level message, and a LaTeX question renders identically in the editor preview and the exam runner.

---

## Phase 3 — Exam creation & randomization engine · ~1.5 weeks

Exam CRUD, blueprint rule builder with live feasibility feedback, assignment to students/batches/classes, marking + duration + attempts + result-visibility config, publish flow (validate → resolve roster → pre-exam backup), exam preview, cancel.

The seeded randomizer, paper materialization, snapshotting, and the scoring functions in `packages/shared`.

**Done when:**

- property test: 1000 generated papers — zero duplicate questions within a paper, every paper satisfies the blueprint exactly, option orders are near-uniformly distributed;
- test: editing a question after generation does not change any existing paper;
- test: publishing with an infeasible blueprint fails at publish with a per-rule shortfall message.

---

## Phase 4 — Student exam engine · ~1.5–2 weeks

The NEET-style runner: separate layout and theme, question pane, large option targets, Previous / Save & Next / Clear Response / Mark for Review, the five-state palette, server-synced timer with warnings at 15/5/1 minutes, submit confirmation showing unanswered counts, auto-submit, read-only post-submit state. Offline buffer + replay. Start/resume logic. Instructions screen. Student dashboard and exam list.

**Done when:**

- kill the browser mid-exam, reopen → identical paper, identical order, every saved answer present, timer correctly reduced;
- pull the network cable for 60s, answer three questions offline, reconnect → all three land exactly once;
- double-click Start in two tabs → one session, no duplicate paper;
- let the clock expire with the tab closed → auto-submitted and scored within 15 seconds.

The disconnect/resume behaviour is the phase's real deliverable. Everything else is UI.

---

## Phase 5 — Evaluation & results · ~1 week

Scoring at submission inside the submit transaction, subject-wise breakdown, rank/percentile computation, release/unrelease control, re-evaluation with a new `evaluator_version`, manual adjustment with a mandatory reason, student result view, answer review screen gated on release + `show_correct_answers`.

**Done when:** a hand-computed fixture exam (correct / wrong / unanswered / multi-correct partial, with negative marking) matches the engine to the decimal, and a student calling the review endpoint before release gets 403 with no key material in the body.

---

## Phase 6 — LAN deployment & Safe Exam Browser · ~1 week

Network detection and admin network screen, bind configuration, nginx static+proxy, production compose, `.seb` generator, Config Key / Browser Exam Key computation, `SebGuard`, URL filter rules, deployment + LAN configuration documentation, backup/restore scripts and the restore drill.

**Done when:** on a real second machine, SEB launches into the exam and a normal Chrome on the same machine is refused with `SEB_REQUIRED`; an edited `.seb` file is refused with `SEB_KEY_MISMATCH`; and a cookie copied out of SEB into Chrome is refused on the next request.

**Blocker to resolve before this phase starts:** lab OS. No SEB on Linux — see `04-security.md §2`.

---

## Phase 7 — Live monitoring & anti-cheating · ~1 week

Socket.IO gateways, heartbeats, the monitoring dashboard with batched deltas, filters and search, session detail drawer, disconnect detection, force-submit / terminate / extra-time with mandatory reasons, security-event ingestion and review workflow, client-side signal collectors, the visible "activity monitored" indicator.

**Done when:** 50 simulated students are visible live with correct per-student progress; disconnecting one shows `DISCONNECTED` within 20s without ending their exam; force-submit lands on the student's screen within 2s and locks the paper; the dashboard stays responsive under the full simulated load.

---

## Phase 8 — Analytics & reports · ~1 week

Admin/staff/student analytics, exam analytics (participation, averages, pass %, difficulty-wise, time distribution), question-wise accuracy and distractor analysis, leaderboards, PDF / Excel / CSV export as background jobs with polling download.

**Done when:** every analytics number is reproducible from a SQL query run by hand, and a 300-student exam exports to PDF and Excel without blocking the API.

---

## Phase 9 — Hardening, testing, deployment · ~1–1.5 weeks

Full RBAC matrix suite, API contract tests, concurrency tests, network-interruption suite, k6 load test at 300 concurrent students, SEB environment test on real lab hardware, backup/restore drill, power-loss simulation, penetration pass against the §5 threat table, installation + LAN + SEB + operations documentation, dry-run exam with real students on real machines.

**Done when:** a full mock exam runs end to end on lab hardware with at least 30 real students, and the backup restore drill succeeds from a cold machine.

**Total: roughly 10–12 weeks** for one developer at a production quality bar. Phases 3, 4, and 6 are the ones that slip, and they slip because of correctness problems rather than UI work.

---

## Sequencing rules

1. **Backend before frontend, per feature.** No screen is built against mock data — guideline #3 of the brief, and the reason most exam systems demo well and fail in the lab.
2. **Tests land with the feature, not after.** Critical paths (scoring, randomization, session lifecycle, permission matrix) are test-first; UI is tested at the happy-path + edge level.
3. **Nothing in Phase 4+ ships without a reconnection test.** Every new exam-runner behaviour gets asked: what happens if the network drops right here?
4. **No feature is removed during a redesign.** A refactor PR that drops working behaviour is a bug, not a cleanup.
5. **Every phase ends with a demo on the LAN**, not on `localhost`. `localhost` hides the entire class of problems this system exists to handle.

---

## Decisions I need from you before Phase 1

Four of these change the schema or the build, so they are cheap now and expensive later.

| #   | Question                                                                                 | My default if you don't specify                                                                                  |
| --- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1   | **Lab operating system** — Windows, macOS, or Linux?                                     | Assume Windows (SEB available). Linux would force the weaker fallback and reshape Phase 6.                       |
| 2   | **Multi-correct scoring** — all-or-nothing, or NEET-2016-style partial credit?           | All-or-nothing default, partial credit as a per-exam flag (both implemented).                                    |
| 3   | **Expected peak concurrent students**                                                    | Design and load-test for 300.                                                                                    |
| 4   | **HTTP or self-signed HTTPS on the LAN?**                                                | HTTP by default, TLS documented as opt-in.                                                                       |
| 5   | **Languages** — English only, or does the question bank need Hindi/regional scripts?     | English-only UI, but UTF-8 question content throughout. Full i18n is a schema change, so say now if you need it. |
| 6   | **Does Staff need question-approval workflow**, or can staff questions go live directly? | Approval workflow included, toggleable per institution.                                                          |

Everything else I will decide as specified in these documents and flag anything that turns out to be load-bearing.
