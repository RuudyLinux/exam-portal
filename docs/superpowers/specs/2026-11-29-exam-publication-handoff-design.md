# Exam Publication Handoff — Design

Date: 2026-11-29
Scope: `packages/shared`, `apps/api`, `apps/web`. One database migration.

## 1. Intent

Keep scheduling and publishing strictly separate. Staff prepare and schedule an
examination and submit it; only an Admin can publish. Admin publishes exactly the
version staff submitted, or returns it with feedback, or rejects it with a reason.
Faculty get flexibility; examination control stays with Admin.

## 2. Requirements (from the owner)

- `exam.publish` strictly admin-only; off the staff grant screen, following the
  `exam.cancel` pattern. Existing staff grants revoked by a safe migration.
- New status `READY_FOR_PUBLICATION`. Submitted exams are locked against staff edits.
- Dedicated Admin pending-publication queue.
- Admin: Publish, Return for changes (mandatory feedback), Reject (mandatory reason).
- Returned exams are editable by authorised staff again and must be resubmitted.
- Preserve submission history, version history, feedback and audit events.
- Admin publishes the exact submitted version. Any change to paper content, marking,
  schedule or student assignments after submission invalidates the submission.
- Preserve roster freezing, blueprint locking, marking locking, window and session
  behaviour. Publication must not duplicate rosters or alter historical attempts.
- No deploy, push or merge without permission.

## 3. What exists today (inspected)

- `ExamStatus` enum: `DRAFT, PUBLISHED, LIVE, CLOSED, CANCELLED`
  (`apps/api/prisma/schema.prisma`, `packages/shared/src/constants/exam.ts`,
  `apps/web/src/lib/endpoints.ts`).
- `exam.publish` is `grantable: true` (`packages/shared/src/constants/permissions.ts`).
  `exam.cancel` is `grantable: false` **and** its route carries `@Roles('ADMIN')`
  (`exams.controller.ts`) — that pair is the pattern to follow.
- `PermissionsService.effectiveFor` adds any `user_permissions` grant row without
  checking grantability, so a stale staff grant row would still confer the code.
  Staff grant writes are validated (`staff.service.ts` rejects non-grantable codes).
- `ExamsService.publish()` requires `DRAFT`, checks window/pass marks/blueprint
  feasibility/eligible roster, then in one transaction replaces `exam_eligible_students`
  and sets `PUBLISHED`, `published_by`, `published_at`.
- Draft-only guards: `update()` (non-DRAFT → Admin only, limited fields),
  `replaceBlueprint()` (`assertDraft`), `remove()` (`assertDraft`).
  `replaceAssignments()` is allowed in DRAFT and PUBLISHED (re-syncs roster when
  PUBLISHED), refused in LIVE/CLOSED/CANCELLED.
- Everything downstream keys on `PUBLISHED | LIVE | CLOSED` only: sweeper
  (PUBLISHED→LIVE→CLOSED), session start, student exam list, monitoring, analytics.
  A new pre-publication status is therefore invisible to students and sessions.
- Papers are generated per student at session start, from the frozen blueprint.
  Question-bank content is not part of an exam "version"; blueprint feasibility is
  re-checked at publish, as today.
- Append-only evidence tables (`audit_logs`, `response_events`, `result_history`,
  `security_events`) have UPDATE/DELETE/TRUNCATE revoked from the app role.
- DB integration tests (`RUN_DB_TESTS=1`) use the dev `DATABASE_URL`; the app role
  `exam_app` cannot create databases.

## 4. Design

### 4.1 States

```
DRAFT ──submit (staff or admin, exam.edit)──▶ READY_FOR_PUBLICATION
READY ──publish (admin)──────────────────────▶ PUBLISHED ─▶ LIVE ─▶ CLOSED   (unchanged)
READY ──return (admin, feedback ≥ 10 chars)──▶ DRAFT          (editable again, resubmit)
READY ──reject (admin, reason ≥ 10 chars)────▶ REJECTED       (terminal, read-only)
READY ──publish finds a changed snapshot────▶ DRAFT          (submission INVALIDATED)
DRAFT ──publish (admin only)─────────────────▶ PUBLISHED      (records an admin
                                                              self-submission first)
any open state ──cancel (admin)──────────────▶ CANCELLED      (pending submission
                                                              marked INVALIDATED)
```

New enum values: `READY_FOR_PUBLICATION`, `REJECTED` (naming follows existing
upper-snake statuses).

### 4.2 Locking

- In `READY_FOR_PUBLICATION` and `REJECTED`: `update`, `replaceBlueprint`,
  `replaceAssignments` and `remove` are refused for **everyone** (409 `EXAM_LOCKED`,
  message tells staff it is awaiting review / tells admin to return it first).
  Changes to a submitted exam can only happen by returning it — so "change after
  submission invalidates it" holds by construction for direct edits.
- Indirect drift is still possible: students joining/leaving an assigned batch or
  class, or an account being deactivated, changes the resolved roster. That is
  caught by the fingerprint check at publish (4.4).

### 4.3 Submission history — new table `exam_submissions`

| column        | type                                  | notes                                               |
| ------------- | ------------------------------------- | --------------------------------------------------- |
| id            | bigserial PK                          |                                                     |
| exam_id       | bigint FK → exams, ON DELETE RESTRICT | history outlives nothing it describes               |
| version       | int                                   | 1, 2, 3… per exam; unique (exam_id, version)        |
| submitted_by  | bigint FK → users, SET NULL           |                                                     |
| submitted_at  | timestamptz                           |                                                     |
| snapshot      | jsonb                                 | canonical exam content (below)                      |
| fingerprint   | char(64)                              | sha256 of the canonical snapshot                    |
| outcome       | enum `submission_outcome`             | PENDING, PUBLISHED, RETURNED, REJECTED, INVALIDATED |
| decided_by    | bigint FK → users, SET NULL           |                                                     |
| decided_at    | timestamptz                           |                                                     |
| decision_note | text                                  | feedback / reason / invalidation cause              |

- Partial unique index: one `PENDING` row per exam.
- CHECK: RETURNED/REJECTED require a non-empty `decision_note`.
- DELETE and TRUNCATE revoked from the app role (UPDATE kept: the decision is
  written onto the row, same pattern as `security_events`).
- **Snapshot contents** (canonical JSON, keys sorted, ids as strings, decimals as
  fixed strings): all exam content/marking/schedule/behaviour fields (`name`,
  `description`, `type`, `instructions`, `durationMinutes`, `windowStart`,
  `windowEnd`, `maxAttempts`, `totalQuestions`, `totalMarks`, `passMarks`,
  `defaultMarks`, `defaultNegativeMarks`, `multiCorrectPolicy`, `randomize*`,
  `allowBackNavigation`, `resultVisibility`, `showCorrectAnswers`,
  `showLeaderboard`, `requireSeb`), blueprint rules (sorted), assignment targets
  (sorted) and the **resolved eligible student ids** (sorted).
  Excluded: SEB keys (machine configuration, admin-only, not exam content), ids,
  timestamps, status.

### 4.4 Publish exactly the submitted version

`publish()` (Admin, `@Roles('ADMIN')`):

1. Status must be `READY_FOR_PUBLICATION`, or `DRAFT` (admin's own one-step path,
   which first records a version with `submitted_by = admin`).
2. Recompute the snapshot and fingerprint inside the transaction.
   Mismatch → mark the pending submission `INVALIDATED` with a note listing which
   parts changed (content / marking / schedule / blueprint / assignments / roster),
   return the exam to `DRAFT`, respond 409 `SUBMISSION_STALE`. Nothing published.
3. Existing checks unchanged (window, pass marks, blueprint feasibility, roster).
4. Roster frozen from the **submitted** snapshot's eligible ids (equal to the
   recomputed ones, proven by step 2).
5. Status flip is conditional (`updateMany where id and status = READY`, count
   must be 1) so two admins publishing at once cannot double-insert the roster;
   the loser gets 409. Roster rows are replaced in the same transaction as today.
6. Submission → `PUBLISHED`, `decided_by/at`. Audit `exam.publish` as today.

Historical attempts are untouched: publication only ever acts on pre-publication
exams, which have no sessions.

### 4.5 Permissions and migration

- `exam.publish` → `grantable: false` in the shared catalog (drops off the staff
  grant screen automatically — it is rendered from `staffGrantablePermissions()`).
- `@Roles('ADMIN')` on `POST /exams/:id/publish`, `/return`, `/reject`.
- Defence in depth: `PermissionsService.effectiveFor` ignores grant rows for
  non-grantable codes when the user is STAFF (`resolve()` updated and unit-tested).
- Submitting needs `exam.edit` + exam scope (staff who prepared it).
- **Migration `20261129000000_exam_publication_handoff`** (transactional where
  Postgres allows):
  1. `ALTER TYPE exam_status ADD VALUE 'READY_FOR_PUBLICATION'`, `'REJECTED'`
     (additive; existing rows unaffected; must commit before use — no row uses it
     in the same migration).
  2. Create `submission_outcome` enum and `exam_submissions` table, indexes,
     CHECK, FKs.
  3. Audit then revoke staff grants: `INSERT INTO audit_logs` one row per
     `(user, exam.publish)` grant held by a STAFF user (action
     `rbac.revoke.migration`, `before` = the grant), then `DELETE` those
     `user_permissions` rows. Also delete `exam.publish` from the STAFF row of
     `role_permissions` if present (it should not be).
  4. Revoke DELETE, TRUNCATE on `exam_submissions` from the app role (same
     `DO $$ … EXCEPTION WHEN insufficient_privilege` pattern as the invariants
     migration).
- **Impact:** additive schema; no existing exam changes status; existing
  `PUBLISHED/LIVE/CLOSED` exams have no submission rows (history starts now);
  any staff member holding `exam.publish` loses it, with an audit row each.
  Locally there are 0 active staff (all test staff are locked).
  Rollback: the enum values cannot be dropped without a type rebuild; the table
  and grants can be restored from the pre-migration backup.

### 4.6 API

| Method | Path                                  | Guard                             | Body                                                                     |
| ------ | ------------------------------------- | --------------------------------- | ------------------------------------------------------------------------ |
| POST   | `/exams/:id/submit`                   | `exam.edit`, scope                | —                                                                        |
| POST   | `/exams/:id/publish`                  | `@Roles('ADMIN')`, `exam.publish` | —                                                                        |
| POST   | `/exams/:id/return`                   | `@Roles('ADMIN')`, `exam.publish` | `{ feedback }` (10–2000)                                                 |
| POST   | `/exams/:id/reject`                   | `@Roles('ADMIN')`, `exam.publish` | `{ reason }` (10–2000)                                                   |
| GET    | `/exams/:id/submissions`              | `exam.view`, scope                | —                                                                        |
| GET    | `/exams?status=READY_FOR_PUBLICATION` | existing                          | list rows gain `pendingSubmission { version, submittedAt, submittedBy }` |

Each mutation carries `@Audit(...)` (`exam.submit`, `exam.return`, `exam.reject`).
New error code `SUBMISSION_STALE`.

### 4.7 Web

- Status pill, list tabs, hub tab visibility for both new statuses (READY behaves
  like DRAFT for viewing; no Settings tab; REJECTED like CANCELLED).
- Exam hub header actions:
  - Staff, DRAFT, `exam.edit`: **Submit for publication** (confirm dialog).
  - Admin, DRAFT: **Publish** (one-step, as today).
  - Admin, READY: **Publish**, **Return for changes** (dialog, feedback required),
    **Reject** (dialog, reason required).
  - Staff, READY: banner "Awaiting admin review — locked".
  - DRAFT after a return: banner with the latest feedback.
  - REJECTED: banner with the reason.
- Overview tab: **Submission history** card (version, who, when, outcome, note).
- Admin **Publication queue** page (`/admin/publication-queue`), sidebar item under
  Assessment with a pending-count badge; rows show exam, submitted by/at, version,
  window, link to the hub. Dashboard "Needs attention" shows the pending count.

### 4.8 Verification

- Shared: permission catalog test (`exam.publish` not grantable), resolve() test.
- API unit tests (no DB): snapshot canonicalisation + fingerprint stability and
  sensitivity; diff-to-reason naming.
- API integration test `exam-publication.integration.test.ts` (live API + DB):
  staff submit → locked for staff and admin edits → admin return (feedback
  required) → staff edit + resubmit (version 2) → admin publish → roster frozen
  once, status PUBLISHED, submission PUBLISHED; reject path; stale path (roster
  drift) → 409 + INVALIDATED + DRAFT; concurrent double publish → one roster;
  staff cannot publish/return/reject even with a stale grant row.
  Existing exams integration tests adjusted where staff published.
- Web unit tests for hub actions, dialogs, queue page, status pill.
- Full suites + typecheck + build.

## 5. Open question for the owner

DB integration tests run against the dev database and create active test accounts
with the public `Live!Pass2026` password. Either a separate test database is
created by a superuser (preferred), or tests run against the dev DB and the
lock script is re-run immediately after.
