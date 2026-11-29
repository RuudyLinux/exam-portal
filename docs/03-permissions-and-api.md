# 03 — Permission Matrix & API Plan

---

## 1. Three-Role Permission Matrix

Legend: **✔** always allowed · **⚙** grantable by Admin per staff member (off by default) · **◐** allowed but scoped to assigned batches/subjects only · **✘** never.

Staff effective permissions = `STAFF role baseline` ∪ `user_permissions where granted=true` − `user_permissions where granted=false`, **then** intersected with their batch/subject assignments by `ScopeGuard`. Both layers always apply: a staff member with `exam.monitor` still cannot see a batch they are not assigned to.

### User & account management

| Capability                                | Admin |            Staff             | Student |
| ----------------------------------------- | :---: | :--------------------------: | :-----: |
| Create / edit / deactivate Admin accounts |   ✔   |              ✘               |    ✘    |
| Create / edit / deactivate Staff accounts |   ✔   |              ✘               |    ✘    |
| Grant or revoke Staff permissions         |   ✔   |              ✘               |    ✘    |
| Assign Staff to subjects / batches        |   ✔   |              ✘               |    ✘    |
| Create / edit / deactivate Students       |   ✔   |     ⚙ `student.manage` ◐     |    ✘    |
| Bulk-import students (CSV/XLSX)           |   ✔   |      ⚙ `student.import`      |    ✘    |
| View student list & profiles              |   ✔   |      ◐ assigned batches      |    ✘    |
| Reset a user's password                   |   ✔   | ⚙ `student.reset_password` ◐ |    ✘    |
| View / edit own profile                   |   ✔   |              ✔               |    ✔    |
| View another student's profile            |   ✔   |              ◐               |    ✘    |

### Academic structure

| Capability                          | Admin |         Staff          | Student  |
| ----------------------------------- | :---: | :--------------------: | :------: |
| Manage classes & batches            |   ✔   |           ✘            |    ✘     |
| Manage subjects / chapters / topics |   ✔   | ⚙ `academics.manage` ◐ |    ✘     |
| View academic structure             |   ✔   |           ✔            | own only |

### Question bank

| Capability                          | Admin |         Staff          |      Student       |
| ----------------------------------- | :---: | :--------------------: | :----------------: |
| View questions                      |   ✔   |  ◐ assigned subjects   |         ✘          |
| Create questions                    |   ✔   | ⚙ `question.create` ◐  |         ✘          |
| Edit questions                      |   ✔   |  ⚙ `question.edit` ◐   |         ✘          |
| Delete (soft) questions             |   ✔   | ⚙ `question.delete` ◐  |         ✘          |
| Bulk-import questions               |   ✔   | ⚙ `question.import` ◐  |         ✘          |
| Approve DRAFT → ACTIVE              |   ✔   | ⚙ `question.approve` ◐ |         ✘          |
| View correct answers / explanations |   ✔   |           ◐            | only after release |

### Examinations

| Capability                                |            Admin            |       Staff       |          Student          |
| ----------------------------------------- | :-------------------------: | :---------------: | :-----------------------: |
| View exams                                |              ✔              |         ◐         |       assigned only       |
| Create exam                               |              ✔              | ⚙ `exam.create` ◐ |             ✘             |
| Edit exam (DRAFT)                         |              ✔              |  ⚙ `exam.edit` ◐  |             ✘             |
| Edit exam after publish                   | ✔ (restricted set, audited) |         ✘         |             ✘             |
| Configure blueprint / randomization       |              ✔              | ⚙ `exam.create` ◐ |             ✘             |
| Assign exam to students/batches           |              ✔              | ⚙ `exam.assign` ◐ |             ✘             |
| Submit exam for publication               |              ✔              |  ⚙ `exam.edit` ◐  |             ✘             |
| Publish / return / reject a submission    |              ✔              |         ✘         |             ✘             |
| Cancel exam                               |              ✔              |         ✘         |             ✘             |
| Configure marking / duration / pass marks |              ✔              | ⚙ `exam.create` ◐ |             ✘             |
| Configure `require_seb`, SEB keys         |              ✔              |         ✘         |             ✘             |
| Take an exam                              |              ✘              |         ✘         | ✔ if eligible & in window |

### Live monitoring

| Capability                        | Admin |          Staff          | Student  |
| --------------------------------- | :---: | :---------------------: | :------: |
| View live monitoring dashboard    |   ✔   |   ⚙ `exam.monitor` ◐    |    ✘     |
| View connection status / progress |   ✔   |            ◐            | own only |
| View security events              |   ✔   |   ⚙ `security.view` ◐   |    ✘     |
| Review / annotate security events |   ✔   |  ⚙ `security.review` ◐  |    ✘     |
| Force-submit a session            |   ✔   | ⚙ `exam.force_submit` ◐ |    ✘     |
| Terminate a session               |   ✔   |  ⚙ `exam.terminate` ◐   |    ✘     |
| Grant extra time                  |   ✔   |  ⚙ `exam.extra_time` ◐  |    ✘     |

### Results & analytics

| Capability                   |            Admin             |          Staff           |     Student     |
| ---------------------------- | :--------------------------: | :----------------------: | :-------------: |
| View all results             |              ✔               | ◐ assigned exams/batches |        ✘        |
| View own results             |              —               |            —             | ✔ when released |
| Release / unrelease results  |              ✔               |   ⚙ `result.release` ◐   |        ✘        |
| Re-evaluate an exam          |              ✔               |            ✘             |        ✘        |
| Manually adjust a score      | ✔ (audited, reason required) |            ✘             |        ✘        |
| View rank / leaderboard      |              ✔               |            ◐             |  ✔ if enabled   |
| View question-wise analytics |              ✔               |            ◐             |        ✘        |
| Export PDF / Excel / CSV     |              ✔               |   ⚙ `report.export` ◐    | own result only |

### System

| Capability                        | Admin |   Staff   | Student |
| --------------------------------- | :---: | :-------: | :-----: |
| Network / IP / port configuration |   ✔   |     ✘     |    ✘    |
| System settings                   |   ✔   |     ✘     |    ✘    |
| View audit logs                   |   ✔   |     ✘     |    ✘    |
| Backup / restore database         |   ✔   |     ✘     |    ✘    |
| System health & diagnostics       |   ✔   | view-only |    ✘    |
| Generate SEB config files         |   ✔   |     ✘     |    ✘    |

### Hard invariants — enforced in the backend, tested in CI

1. A Student can never read `question_options.is_correct` or `explanation` for an exam whose release conditions are unmet. Enforced by a dedicated serializer, not by hand-written selects.
2. A Student can only ever touch `exam_sessions` where `student_id = me`. Enforced by `ScopeGuard` on every `/exam-session/*` route.
3. A Student can never write to `marks_obtained`, `ends_at`, `status`, or any response for a session not `IN_PROGRESS`.
4. Staff can never read or write anything outside their assigned subjects/batches, regardless of granted permissions.
5. Staff can never read or modify any `users` row with role ADMIN or STAFF.
6. Every mutating request writes an `audit_logs` row, including the actor, before-image, and after-image.

---

## 2. API Plan

Base: `/api/v1`. JSON. Cookie session auth (`httpOnly`, `SameSite=Strict`, `Secure` when TLS on). CSRF via double-submit token on all mutating requests. Every list endpoint takes `?page&limit&sort&q` and returns `{ data, meta:{ page, limit, total } }`.

### Auth — `/auth`

| Method | Path                    | Role   | Notes                                                                                         |
| ------ | ----------------------- | ------ | --------------------------------------------------------------------------------------------- |
| POST   | `/auth/admin/login`     | public | separate endpoint per role; a Student credential at the admin endpoint is rejected and logged |
| POST   | `/auth/staff/login`     | public |                                                                                               |
| POST   | `/auth/student/login`   | public | also returns eligible exams and any `IN_PROGRESS` session                                     |
| POST   | `/auth/logout`          | any    | revokes the `auth_sessions` row                                                               |
| GET    | `/auth/me`              | any    | user + effective permissions + role                                                           |
| POST   | `/auth/change-password` | any    | required when `must_change_password`                                                          |
| GET    | `/auth/csrf`            | any    |                                                                                               |

Rate-limited 5/min/IP + per-username. 5 failures → 15-minute lock (`locked_until`). Generic failure message — never "no such user" vs "wrong password".

### RBAC — `/rbac`

| Method | Path                          | Permission |
| ------ | ----------------------------- | ---------- |
| GET    | `/rbac/permissions`           | admin      |
| GET    | `/rbac/staff/:id/permissions` | admin      |
| PUT    | `/rbac/staff/:id/permissions` | admin      |

### Users, students, staff

| Method   | Path                                           | Permission                                                  |
| -------- | ---------------------------------------------- | ----------------------------------------------------------- |
| GET/POST | `/staff` · GET/PATCH/DELETE `/staff/:id`       | admin                                                       |
| PUT      | `/staff/:id/assignments`                       | admin — subjects + batches                                  |
| GET/POST | `/students` · GET/PATCH/DELETE `/students/:id` | `student.manage` ◐                                          |
| POST     | `/students/import`                             | `student.import` — multipart, returns `import_job_id`       |
| GET      | `/students/import/:jobId`                      | poll validation + result                                    |
| GET      | `/students/import/template`                    | CSV template download                                       |
| POST     | `/students/:id/reset-password`                 | `student.reset_password` — returns a one-time temp password |

### Academics

`GET/POST/PATCH/DELETE` on `/classes`, `/batches`, `/subjects`, `/chapters`, `/topics`. Admin, or staff with `academics.manage` scoped to assigned subjects.

### Questions — `/questions`

| Method | Path                         | Permission                                                                                               |
| ------ | ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| GET    | `/questions`                 | `question.view` ◐ — filters: `subject_id, chapter_id, topic_id, difficulty, type, status, q` (full-text) |
| POST   | `/questions`                 | `question.create` ◐                                                                                      |
| GET    | `/questions/:id`             | `question.view` ◐                                                                                        |
| PATCH  | `/questions/:id`             | `question.edit` ◐                                                                                        |
| DELETE | `/questions/:id`             | `question.delete` ◐ — soft delete; blocked if used in a non-draft exam paper                             |
| POST   | `/questions/:id/duplicate`   | `question.create` ◐                                                                                      |
| POST   | `/questions/:id/approve`     | `question.approve` ◐                                                                                     |
| POST   | `/questions/import`          | `question.import` ◐ — ZIP: `questions.csv` + `images/`                                                   |
| GET    | `/questions/import/template` | —                                                                                                        |
| POST   | `/questions/media`           | `question.create` ◐ — image upload, type+size validated, re-encoded, random filename                     |
| GET    | `/questions/stats`           | bank counts by subject/chapter/difficulty — drives blueprint feasibility UI                              |

### Exams — `/exams`

| Method | Path                            | Permission                                                                   |
| ------ | ------------------------------- | ---------------------------------------------------------------------------- |
| GET    | `/exams`                        | `exam.view` ◐                                                                |
| POST   | `/exams`                        | `exam.create` ◐                                                              |
| GET    | `/exams/:id`                    | `exam.view` ◐                                                                |
| PATCH  | `/exams/:id`                    | `exam.edit` ◐ — DRAFT only, except the admin-restricted post-publish set     |
| DELETE | `/exams/:id`                    | admin — DRAFT only                                                           |
| PUT    | `/exams/:id/blueprint`          | `exam.create` ◐                                                              |
| POST   | `/exams/:id/blueprint/validate` | checks every rule's pool size; returns per-rule shortfalls                   |
| PUT    | `/exams/:id/assignments`        | `exam.assign` ◐                                                              |
| GET    | `/exams/:id/eligible-students`  | `exam.view` ◐                                                                |
| POST   | `/exams/:id/preview`            | `exam.view` ◐ — generates a throwaway paper, never persisted as a real paper |
| POST   | `/exams/:id/submit`             | `exam.edit` ◐ — DRAFT → READY_FOR_PUBLICATION; records a versioned snapshot  |
| GET    | `/exams/:id/submissions`        | `exam.view` ◐ — every submitted version, outcome and note, newest first      |
| POST   | `/exams/:id/publish`            | admin — publishes the exact submitted version (or an admin's own draft)      |
| POST   | `/exams/:id/return`             | admin — `{ feedback }` ≥ 10 chars; back to DRAFT for resubmission            |
| POST   | `/exams/:id/reject`             | admin — `{ reason }` ≥ 10 chars; REJECTED, final                             |
| POST   | `/exams/:id/cancel`             | admin — reason required                                                      |
| GET    | `/exams/:id/seb-config`         | admin — downloads the generated `.seb` file                                  |
| GET    | `/system/settings/publication`  | admin + `exam.publish` — `{ requireSecondAdmin }`                            |
| PUT    | `/system/settings/publication`  | admin + `exam.publish` — audited; turning on needs ≥ 2 active admins         |

### Student exam runtime — `/exam-session`

The hot path. Every route re-validates ownership, session status, and the clock server-side.

| Method | Path                               | Notes                                                                                                |
| ------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| GET    | `/student/exams`                   | upcoming / available / completed, with eligibility and attempts-left                                 |
| GET    | `/student/exams/:id/instructions`  | pre-start screen                                                                                     |
| POST   | `/exam-session/start`              | `{exam_id}` → creates **or returns the existing** session. Idempotent.                               |
| GET    | `/exam-session/:id`                | session state + full paper (**answer key stripped**) + saved responses                               |
| GET    | `/exam-session/:id/clock`          | `{ server_now, ends_at, remaining_sec }` — the only time source                                      |
| POST   | `/exam-session/:id/response`       | `{ paper_question_id, selected_option_ids, state, revision, time_spent_ms }`; stale `revision` → 409 |
| POST   | `/exam-session/:id/response/bulk`  | offline replay after reconnect, same idempotency                                                     |
| POST   | `/exam-session/:id/heartbeat`      | every 10s; `{ answered, unanswered, marked }` for monitoring                                         |
| POST   | `/exam-session/:id/security-event` | client-reported blur / fullscreen-exit / nav attempt — **recorded, never auto-punitive**             |
| POST   | `/exam-session/:id/submit`         | `{ confirm: true }` → evaluate + lock. Idempotent; a second call returns the same result.            |
| GET    | `/exam-session/:id/summary`        | post-submit: counts only, no score unless released                                                   |

`GET /exam-session/:id` returns each question as `{ position, body, image, type, marks, negative_marks, options:[{id, body, image}] }` — no `is_correct`, no `explanation`, options already in this student's stored order. The serializer is the enforcement point and has its own test suite.

### Monitoring — `/monitoring` + WebSocket

| Method | Path                                    | Permission                                                              |
| ------ | --------------------------------------- | ----------------------------------------------------------------------- |
| GET    | `/monitoring/live`                      | `exam.monitor` ◐ — active exams summary                                 |
| GET    | `/monitoring/exams/:id/sessions`        | `exam.monitor` ◐ — filter by batch/class/status, search by student code |
| GET    | `/monitoring/sessions/:id`              | `exam.monitor` ◐ — detail: progress, events, connection, machine        |
| POST   | `/monitoring/sessions/:id/force-submit` | `exam.force_submit` ◐ — reason required, audited                        |
| POST   | `/monitoring/sessions/:id/terminate`    | `exam.terminate` ◐ — reason required, audited                           |
| POST   | `/monitoring/sessions/:id/extra-time`   | `exam.extra_time` ◐ — minutes + reason, audited                         |
| GET    | `/security-events`                      | `security.view` ◐                                                       |
| POST   | `/security-events/:id/review`           | `security.review` ◐ — outcome + note                                    |

**Socket.IO namespaces**

| Namespace  | Who                                                           | Events                                                                                                                |
| ---------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `/exam`    | authenticated student, joined to room `session:{id}`          | ← `clock:sync`, `exam:force_submit`, `exam:terminated`, `admin:message` · → `heartbeat`, `progress`, `security:event` |
| `/monitor` | admin / staff with `exam.monitor`, joined to room `exam:{id}` | ← `roster:snapshot` (on join), `roster:delta` (batched every 5s), `session:disconnected`, `security:alert`            |

The monitor namespace receives **batched deltas**, never one message per student action. 300 students × per-action events would saturate the dashboard; a 5-second aggregated delta is indistinguishable to a human invigilator and costs ~1/50th the traffic.

### Results — `/results`

| Method | Path                            | Permission                                                              |
| ------ | ------------------------------- | ----------------------------------------------------------------------- |
| GET    | `/results/exams/:id`            | `result.view` ◐ — all students, ranks, stats                            |
| GET    | `/results/sessions/:id`         | `result.view` ◐ / student if own + released                             |
| GET    | `/results/sessions/:id/review`  | answer-by-answer review — **gated on `show_correct_answers` + release** |
| POST   | `/exams/:id/results/release`    | `result.release` ◐                                                      |
| POST   | `/exams/:id/results/unrelease`  | `result.release` ◐                                                      |
| POST   | `/exams/:id/results/reevaluate` | admin — reason required, new `evaluator_version`, fully audited         |
| PATCH  | `/results/:id/adjust`           | admin — manual override, reason mandatory, audited                      |
| GET    | `/student/results`              | student — own history, released only                                    |

### Analytics & reports

| Method | Path                             | Permission                                                                 |
| ------ | -------------------------------- | -------------------------------------------------------------------------- |
| GET    | `/analytics/overview`            | admin dashboard aggregates                                                 |
| GET    | `/analytics/students/:id`        | `result.view` ◐ / own                                                      |
| GET    | `/analytics/exams/:id`           | `result.view` ◐ — participation, averages, pass %, difficulty-wise         |
| GET    | `/analytics/exams/:id/questions` | `result.view` ◐ — per-question accuracy, discrimination, distractor spread |
| POST   | `/reports/exams/:id/export`      | `report.export` ◐ — `{ format: pdf\|xlsx\|csv, scope }` → job id           |
| GET    | `/reports/jobs/:id`              | poll + download                                                            |

Question-wise analytics is the module that improves the question bank over time: a question answered correctly by 5% of students is usually broken, not hard.

### System — `/system`

| Method  | Path                 | Permission                                                                |
| ------- | -------------------- | ------------------------------------------------------------------------- |
| GET     | `/system/network`    | admin — interfaces, bound IP, port, student URL, reachability             |
| GET     | `/system/health`     | admin — db, disk, uptime, active sessions, socket count                   |
| GET/PUT | `/system/settings`   | admin                                                                     |
| GET     | `/system/audit-logs` | admin — filter by actor/entity/action/date                                |
| POST    | `/system/backup`     | admin                                                                     |
| GET     | `/system/backups`    | admin                                                                     |
| POST    | `/system/restore`    | admin — **double confirmation, refuses while any session is IN_PROGRESS** |

### Error contract

```json
{
  "error": {
    "code": "EXAM_WINDOW_CLOSED",
    "message": "This examination is no longer accepting submissions.",
    "details": {}
  }
}
```

Stable machine-readable `code`, student-safe `message`. Codes used by the exam runner to drive UI: `SESSION_ALREADY_SUBMITTED`, `STALE_REVISION`, `EXAM_WINDOW_CLOSED`, `SEB_REQUIRED`, `SEB_KEY_MISMATCH`, `DUPLICATE_SESSION`, `ATTEMPTS_EXHAUSTED`, `NOT_ELIGIBLE`.

Internal errors never leak stack traces or SQL to a client. 500s carry a correlation id that appears in the server log.

## Publication handoff

Staff prepare and schedule an examination and submit it; only an Admin publishes it.
`exam.publish` is admin-only: it is not on the staff grant screen, its routes carry
`@Roles('ADMIN')`, and a staff grant row for it (or any other admin-only code) is
ignored when permissions are resolved.

```
DRAFT ─submit─▶ READY_FOR_PUBLICATION ─publish─▶ PUBLISHED ─▶ LIVE ─▶ CLOSED
                        │  └─return (feedback)─▶ DRAFT (edit, resubmit)
                        └─reject (reason)──────▶ REJECTED (final)
```

- A submitted or rejected exam cannot be edited by anyone (settings, blueprint,
  assignments, deletion). It changes only by being returned.
- Each submission stores a canonical snapshot (content, marking, schedule,
  blueprint, assignment targets and the resolved roster) and its sha256
  fingerprint in `exam_submissions`. Publishing recomputes it; if anything differs
  (e.g. a student joined an assigned batch), the submission is marked
  `INVALIDATED`, the exam returns to DRAFT and the response is 409
  `SUBMISSION_STALE` naming what changed. Nothing is published.
- Publication freezes the roster from the submitted snapshot and flips the status
  conditionally, so concurrent publishes cannot create a second roster.
- `exam_submissions` rows are never deleted (DELETE/TRUNCATE revoked from the app
  role); an exam with submission history cannot be deleted, only cancelled.
  Cancelling a submitted exam invalidates its pending version.
- An Admin may publish their own draft in one step; it is still recorded as a
  version, so history is complete.
- **Second-admin setting** (`requireSecondAdmin`, System page, off by default).
  When on, an Admin cannot publish an exam they created or submitted: the response
  is 403 `SECOND_APPROVER_REQUIRED` and nothing changes. They submit it instead,
  and a different Admin publishes it. Staff submissions still need one Admin. It
  can only be turned on while at least two active Admins exist, so a single-admin
  installation is never locked out; turning it off is always allowed.
- Migration `20261129000000_exam_publication_handoff` removed every staff
  `exam.publish` grant, writing one `rbac.revoke.migration` audit row per grant.
