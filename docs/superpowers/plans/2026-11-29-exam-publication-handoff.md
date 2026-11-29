# Exam Publication Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff submit a scheduled exam for publication; only Admin publishes (exactly the submitted version), returns it with feedback, or rejects it.

**Architecture:** New statuses `READY_FOR_PUBLICATION`, `REJECTED` and an append-only-ish `exam_submissions` table holding a canonical snapshot + sha256 fingerprint per submitted version. `ExamsService` gains submit/return/reject and a snapshot-verified publish; locking extends existing draft guards. Web gets hub actions, history, and an admin queue.

**Tech Stack:** NestJS 11, Prisma, PostgreSQL, zod (`@exam/shared`), React 18, TanStack Query, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-exam-publication-handoff-design.md`

Commands (repo root):

- Shared tests: `pnpm --filter @exam/shared test`
- API unit: `pnpm --filter @exam/api test`
- API DB integration (dev DB, then re-lock — owner chose B): `RUN_DB_TESTS=1 pnpm --filter @exam/api exec vitest run test/<file>`
- Web: `pnpm --filter @exam/web test`, `typecheck`, `build`
- Re-lock after any DB integration run: `psql -f <scratchpad>/lock.sql` (locks every user except `admin`)

## Global Constraints

- Statuses: `READY_FOR_PUBLICATION`, `REJECTED`. Outcomes: `PENDING, PUBLISHED, RETURNED, REJECTED, INVALIDATED`.
- `exam.publish` `grantable: false`; `@Roles('ADMIN')` on publish/return/reject (the `exam.cancel` pattern).
- Feedback/reason: trimmed, 10–2000 chars.
- Submit requires `exam.edit` + exam scope.
- READY and REJECTED exams: `update`, `replaceBlueprint`, `replaceAssignments`, `remove` refused for everyone (409 `EXAM_LOCKED`).
- Publish from READY verifies fingerprint; mismatch → submission `INVALIDATED`, exam `DRAFT`, 409 `SUBMISSION_STALE`, nothing published.
- Admin may publish a DRAFT directly; a submission row (submitted_by admin) is recorded and immediately marked PUBLISHED.
- Roster frozen from the snapshot's eligible ids; status flip conditional (single winner).
- Snapshot excludes SEB keys, ids of the exam, timestamps, status.
- Never touch `PUBLISHED/LIVE/CLOSED` behaviour, sessions or results.
- No push, merge or deploy. Back up the DB before applying the migration. Re-lock test accounts after every DB integration run.

## Review Focus

1. Two admins publish the same READY exam at once → exactly one roster, one 200, one 409. (Task 5 test.)
2. Student added to an assigned batch after submission → publish refuses with SUBMISSION_STALE naming "roster". (Task 5 test.)
3. Staff holding a leftover `exam.publish` grant row → still 403 on publish/return/reject. (Task 2 + Task 5 tests.)
4. Return/reject with whitespace-only text → 400, no state change. (Task 5 test.)
5. Admin cancels a READY exam → submission INVALIDATED, no PENDING left. (Task 5 test.)

---

### Task 1: Shared constants and schemas

**Files:** Modify `packages/shared/src/constants/exam.ts`, `constants/permissions.ts`, `constants/errors.ts`, `schemas/exam.schema.ts`; tests in `constants/permissions.test.ts`, new `schemas/exam-publication.test.ts`.

**Produces:**

- `EXAM_STATUSES` += `'READY_FOR_PUBLICATION','REJECTED'` (after DRAFT, and at end).
- `SUBMISSION_OUTCOMES = ['PENDING','PUBLISHED','RETURNED','REJECTED','INVALIDATED'] as const`, `type SubmissionOutcome`.
- `ERROR_CODES.SUBMISSION_STALE`.
- `returnExamSchema = z.object({ feedback })`, `rejectExamSchema = z.object({ reason })` — trimmed string 10–2000; types `ReturnExamInput`, `RejectExamInput`.

- [ ] Tests: `exam.publish` not in `staffGrantablePermissions()`; schemas reject `'   short   '` and accept 10 chars; reject 2001 chars.
- [ ] Run → FAIL. Implement. Run → PASS. Commit `feat(shared): publication statuses, outcomes and schemas`.

### Task 2: Permission resolution ignores non-grantable staff grants

**Files:** `apps/api/src/modules/rbac/permissions.service.ts`; test `permissions.service.test.ts` (new, beside it).

**Produces:** `PermissionsService.resolve(baseline, overrides, role?: UserRole)` — when `role === 'STAFF'`, a granted override whose code is not `grantableToStaff` (per `PERMISSION_BY_CODE`) is ignored. `effectiveFor` passes the role.

- [ ] Test: `resolve(['exam.view'], [{code:'exam.publish',granted:true}], 'STAFF')` excludes `exam.publish`; for `'ADMIN'` overrides behave as before; grantable codes still added for STAFF.
- [ ] FAIL → implement → PASS. Commit.

### Task 3: Schema and migration

**Files:** `apps/api/prisma/schema.prisma`; create `apps/api/prisma/migrations/20261129000000_exam_publication_handoff/migration.sql`.

**Produces:** enum values; `enum SubmissionOutcome` (`@@map("submission_outcome")`); `model ExamSubmission` (`@@map("exam_submissions")`) per spec §4.3 with relations `exam` (Restrict), `submittedBy`/`decidedBy` (SetNull); `Exam.submissions`, `User` back-relations.

SQL (beyond Prisma's generated DDL): partial unique index `exam_submissions_one_pending ON (exam_id) WHERE outcome='PENDING'`; unique `(exam_id, version)`; CHECK `outcome NOT IN ('RETURNED','REJECTED') OR length(btrim(decision_note)) >= 10`; audit-then-delete staff `exam.publish` grants; delete STAFF role_permissions row for it; `DO $$ … REVOKE DELETE, TRUNCATE ON exam_submissions … EXCEPTION WHEN insufficient_privilege` block.

- [ ] Back up DB (`pg_dump -Fc` to `backups-local/`).
- [ ] Generate SQL with `prisma migrate diff --from-schema-datasource --to-schema-datamodel --script`, then append the manual parts. Note: `ALTER TYPE … ADD VALUE` cannot run inside a transaction block alongside use of the value — none of this migration uses the values.
- [ ] Apply: `pnpm --filter @exam/api exec prisma migrate deploy`; then `prisma generate`. Expected: applied, `exam_submissions` exists, `has_table_privilege('exam_submissions','DELETE')` false.
- [ ] API typecheck passes. Commit.

### Task 4: Snapshot and fingerprint (pure)

**Files:** create `apps/api/src/modules/exams/exam-snapshot.ts` + `exam-snapshot.test.ts`.

**Produces:**

- `interface SnapshotSource { exam: {…fields per spec}, rules: {subjectId, chapterId, difficulty, questionCount, marksOverride, negativeOverride}[], targets: {targetType, targetId}[], eligible: bigint[] }`
- `buildSnapshot(src): { snapshot: ExamSnapshot; fingerprint: string }` — canonical: decimals `Number(x).toFixed(2)`, dates ISO, bigint→string, arrays sorted (rules by JSON string, targets by `type:id`, eligible numerically), keys sorted recursively; sha256 hex of `JSON.stringify`.
- `diffSnapshot(a, b): ('content'|'marking'|'schedule'|'blueprint'|'assignments'|'roster')[]` — field groups: schedule = windowStart/windowEnd/durationMinutes; marking = totalMarks/passMarks/defaultMarks/defaultNegativeMarks/multiCorrectPolicy; content = remaining exam fields; blueprint = rules; assignments = targets; roster = eligible.

- [ ] Tests: same input in different array order → same fingerprint; Decimal `'4'` vs `4.00` same; changing windowEnd → diff `['schedule']`; adding an eligible id → `['roster']`; fingerprint is 64 hex chars.
- [ ] FAIL → implement → PASS. Commit.

### Task 5: Service + controller workflow

**Files:** `apps/api/src/modules/exams/exams.service.ts`, `exams.controller.ts`; test create `apps/api/test/exam-publication.integration.test.ts`; adjust `test/exams.integration.test.ts`, `test/permission-matrix.integration.test.ts` (publish now `adminOnly: true`).

**Produces (service):**

- `submit(user, id)` → DRAFT only (else 409 EXAM_LOCKED); runs `publishProblems(exam)` (extracted from current publish checks) → 400 EXAM_NOT_PUBLISHABLE with problems; builds snapshot (eligible via `resolveEligible`); in a transaction inserts submission `version = max+1`, `PENDING`, and `updateMany({id, status:'DRAFT'}) → READY` (count 1 else 409).
- `publish(user, id)` → READY: load PENDING; rebuild snapshot in transaction; mismatch → INVALIDATED (note `Changed after submission: <groups>`), exam→DRAFT, then throw 409 SUBMISSION_STALE `{ changed }` (commit the invalidation before throwing: do it in its own transaction). Match → `publishProblems`; roster from snapshot eligible; conditional flip READY→PUBLISHED; submission PUBLISHED. DRAFT (admin): create submission and publish in one transaction.
- `returnForChanges(user, id, feedback)`, `reject(user, id, reason)` → READY only; submission RETURNED/REJECTED with note; exam DRAFT/REJECTED; conditional flips.
- `submissions(id)` → rows newest first with `submittedBy/decidedBy {id, fullName}`.
- Locks: `update`, `replaceBlueprint`, `replaceAssignments`, `remove` refuse READY/REJECTED; `remove` refuses a DRAFT that has submission history (409, "cancel instead").
- `cancel` marks a PENDING submission INVALIDATED (note `Exam cancelled`).
- List select gains `submissions: { where: { outcome: 'PENDING' }, take: 1, select: { version, submittedAt, submittedBy: { select: { id, fullName } } } }`, mapped to `pendingSubmission` (or null).

**Controller:** `POST :id/submit` (`exam.edit`, Scope, Audit `exam.submit`); `POST :id/publish` add `@Roles('ADMIN')`; `POST :id/return` / `:id/reject` (`@Roles('ADMIN')`, `exam.publish`, zod body, Audit); `GET :id/submissions` (`exam.view`, Scope).

- [ ] Integration tests (each named for its behaviour): staff submit → READY + version 1; staff PATCH/blueprint/assignments 409; admin PATCH 409; return without feedback 400 and whitespace 400; return → DRAFT + RETURNED note; staff edit + resubmit → version 2; publish → PUBLISHED, roster count = eligible, submission PUBLISHED, `exam_eligible_students` count exact; reject path → REJECTED terminal (submit 409, publish 409); stale: add a student to the assigned batch after submit → publish 409 SUBMISSION_STALE `changed` contains `roster`, exam DRAFT, submission INVALIDATED; concurrency: `Promise.all` two publishes → statuses `[200, 409]` and roster rows = eligible; staff with a granted `exam.publish` row → 403 on publish/return/reject; cancel READY → INVALIDATED; admin direct DRAFT publish → one PUBLISHED submission; `GET /exams?status=READY_FOR_PUBLICATION` row has `pendingSubmission.version`.
- [ ] Run (`RUN_DB_TESTS=1`) → FAIL. Implement. → PASS. Run `exams`, `permission-matrix`, `exam-session` integration files → PASS. **Re-lock.** API unit suite + typecheck PASS. Commit.

### Task 6: Web — types, status, hub workflow

**Files:** `apps/web/src/lib/endpoints.ts`, `components/ui/Display.tsx`, `features/exams/ExamsPage.tsx`, `features/exams/hub/hubTabs.ts`, `features/exams/hub/ExamHubPage.tsx`; tests `hub/hub.test.tsx`, new `hub/publication.test.tsx`.

**Produces:** `ExamStatusValue` += both; `exams.submit/returnForChanges/reject/submissions` client fns; `ExamListRow.pendingSubmission`; `StatusPill` labels "Ready for publication" (warning tone) / "Rejected" (danger); list tabs include both; `visibleHubTabs`: READY → overview, questions, seb (if `exam.seb_config`); REJECTED → overview, questions. Hub header: staff DRAFT + `exam.edit` & role STAFF → "Submit for publication" (confirm); admin DRAFT/READY → Publish; admin READY → Return / Reject dialogs (`Dialog`, `TextareaField`, submit disabled until ≥10 trimmed chars); banners (READY for staff: awaiting review; DRAFT with latest RETURNED: feedback; REJECTED: reason; stale 409: names changed groups). Overview: "Submission history" card.

- [ ] Tests: visibleHubTabs for READY/REJECTED; staff sees Submit not Publish; admin READY sees Publish/Return/Reject; Return dialog button disabled for 9 chars, enabled for 10, posts `{feedback}`; history card lists versions with outcomes; returned banner shows feedback.
- [ ] FAIL → implement → PASS; web suite + typecheck. Commit.

### Task 7: Web — admin publication queue

**Files:** create `apps/web/src/features/exams/PublicationQueuePage.tsx`; modify `layouts/nav.ts` (Assessment: "Publication queue", `/admin/publication-queue`, permission `exam.publish`, badge `pendingCount`), `layouts/Sidebar.tsx` (badge), `router.tsx`, `features/dashboard/NeedsAttention.tsx` (pending count item, admin only); tests new `PublicationQueuePage.test.tsx`, update `layouts/shell.test.tsx`.

- [ ] Tests: queue lists READY exams with version and submitter, rows link to hub overview; empty state; sidebar shows item only with `exam.publish`; NeedsAttention shows "N exams awaiting publication".
- [ ] FAIL → implement → PASS; suite + typecheck + build. Commit.

### Task 8: Docs and final verification

**Files:** `docs/03-permissions-and-api.md` (exam.publish admin-only; new endpoints; states).

- [ ] Update docs. Run shared, API unit, web suites, typechecks, build; DB integration files from Task 5; re-lock; smoke e2e. Commit.
