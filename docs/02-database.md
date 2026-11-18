# 02 — Database Design

PostgreSQL 16. Normalized, with two deliberate denormalizations (paper snapshots, result breakdowns) that are explained where they appear.

---

## 1. ER Diagram

```mermaid
erDiagram
    USERS ||--o| STUDENTS : "profile"
    USERS ||--o| STAFF_PROFILES : "profile"
    USERS ||--o{ USER_PERMISSIONS : "granted"
    ROLES ||--o{ ROLE_PERMISSIONS : has
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : in
    PERMISSIONS ||--o{ USER_PERMISSIONS : in
    USERS }o--|| ROLES : "role"

    CLASSES ||--o{ BATCHES : contains
    CLASSES ||--o{ STUDENTS : enrolls
    BATCHES ||--o{ STUDENTS : groups
    SUBJECTS ||--o{ CHAPTERS : contains
    CHAPTERS ||--o{ TOPICS : contains

    STAFF_PROFILES ||--o{ STAFF_SUBJECT_ASSIGNMENTS : teaches
    STAFF_PROFILES ||--o{ STAFF_BATCH_ASSIGNMENTS : supervises
    SUBJECTS ||--o{ STAFF_SUBJECT_ASSIGNMENTS : ""
    BATCHES ||--o{ STAFF_BATCH_ASSIGNMENTS : ""

    SUBJECTS ||--o{ QUESTIONS : categorizes
    CHAPTERS ||--o{ QUESTIONS : categorizes
    TOPICS ||--o{ QUESTIONS : categorizes
    QUESTIONS ||--|{ QUESTION_OPTIONS : has

    EXAMS ||--|{ EXAM_BLUEPRINT_RULES : "composed by"
    EXAMS ||--o{ EXAM_ASSIGNMENTS : "targets"
    EXAMS ||--o{ EXAM_ELIGIBLE_STUDENTS : "resolves to"
    EXAMS ||--o{ EXAM_PAPERS : generates
    STUDENTS ||--o{ EXAM_ELIGIBLE_STUDENTS : ""
    STUDENTS ||--o{ EXAM_PAPERS : receives

    EXAM_PAPERS ||--|{ EXAM_PAPER_QUESTIONS : contains
    QUESTIONS ||--o{ EXAM_PAPER_QUESTIONS : "snapshot of"

    EXAM_PAPERS ||--|| EXAM_SESSIONS : "taken in"
    EXAM_SESSIONS ||--o{ STUDENT_RESPONSES : records
    EXAM_SESSIONS ||--o{ RESPONSE_EVENTS : logs
    EXAM_SESSIONS ||--o{ SECURITY_EVENTS : raises
    EXAM_PAPER_QUESTIONS ||--o| STUDENT_RESPONSES : "answered as"

    EXAM_SESSIONS ||--o| EXAM_RESULTS : "evaluates to"
    EXAM_RESULTS ||--o{ RESULT_SUBJECT_BREAKDOWN : "broken down by"

    USERS ||--o{ AUDIT_LOGS : performs
    USERS ||--o{ AUTH_SESSIONS : owns
    USERS ||--o{ IMPORT_JOBS : runs
```

### The four relationships that matter most

- `EXAMS → EXAM_PAPERS → EXAM_PAPER_QUESTIONS` — one paper per student per attempt, materialized once.
- `EXAM_PAPERS → EXAM_SESSIONS → STUDENT_RESPONSES` — responses hang off the _session_, and point at `exam_paper_questions`, not at `questions`. A response can therefore never be mis-mapped if the question bank changes.
- `EXAM_SESSIONS → EXAM_RESULTS` — exactly one result per session, written in a transaction at submission.
- `QUESTIONS → QUESTION_OPTIONS.is_correct` — the only place the answer key lives, and the one column that must never reach a student before release.

---

## 2. Schema (PostgreSQL DDL)

### Enums

```sql
CREATE TYPE user_role        AS ENUM ('ADMIN','STAFF','STUDENT');
CREATE TYPE user_status      AS ENUM ('ACTIVE','INACTIVE','SUSPENDED');
CREATE TYPE question_type    AS ENUM ('SINGLE_CORRECT','MULTI_CORRECT');
CREATE TYPE difficulty       AS ENUM ('EASY','MEDIUM','HARD');
CREATE TYPE question_status  AS ENUM ('DRAFT','ACTIVE','RETIRED');
CREATE TYPE exam_type        AS ENUM ('FULL_LENGTH','SUBJECT_WISE','CHAPTER_WISE','PRACTICE','MOCK');
CREATE TYPE exam_status      AS ENUM ('DRAFT','PUBLISHED','LIVE','CLOSED','CANCELLED');
CREATE TYPE result_visibility AS ENUM ('IMMEDIATE','AFTER_WINDOW','MANUAL','HIDDEN');
CREATE TYPE session_status   AS ENUM ('IN_PROGRESS','SUBMITTED','AUTO_SUBMITTED','TERMINATED','ABANDONED');
CREATE TYPE response_state   AS ENUM ('NOT_VISITED','NOT_ANSWERED','ANSWERED','MARKED','ANSWERED_MARKED');
CREATE TYPE assignment_target AS ENUM ('STUDENT','BATCH','CLASS');
CREATE TYPE event_severity   AS ENUM ('INFO','WARNING','CRITICAL');
CREATE TYPE multi_correct_policy AS ENUM ('ALL_OR_NOTHING','PARTIAL_CREDIT');
```

### Identity, roles, permissions

```sql
CREATE TABLE users (
  id                BIGSERIAL PRIMARY KEY,
  username          CITEXT NOT NULL UNIQUE,
  email             CITEXT UNIQUE,
  password_hash     TEXT NOT NULL,
  role              user_role NOT NULL,
  full_name         TEXT NOT NULL,
  phone             TEXT,
  status            user_status NOT NULL DEFAULT 'ACTIVE',
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts   SMALLINT NOT NULL DEFAULT 0,
  locked_until      TIMESTAMPTZ,
  last_login_at     TIMESTAMPTZ,
  created_by        BIGINT REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ
);
CREATE INDEX idx_users_role_status ON users(role, status) WHERE deleted_at IS NULL;

CREATE TABLE permissions (
  id      SERIAL PRIMARY KEY,
  code    TEXT NOT NULL UNIQUE,          -- 'question.create', 'exam.publish', …
  module  TEXT NOT NULL,
  label   TEXT NOT NULL,
  grantable_to_staff BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE roles (
  id    SERIAL PRIMARY KEY,
  code  user_role NOT NULL UNIQUE,
  label TEXT NOT NULL
);

CREATE TABLE role_permissions (
  role_id       INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- per-staff grants on top of the STAFF role baseline; granted=false is an explicit revoke
CREATE TABLE user_permissions (
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  granted       BOOLEAN NOT NULL DEFAULT TRUE,
  granted_by    BIGINT REFERENCES users(id),
  granted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission_id)
);

-- auth sessions (server-side; cookie holds only the sid)
CREATE TABLE auth_sessions (
  sid         TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address  INET,
  user_agent  TEXT,
  is_seb      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_auth_sessions_expiry ON auth_sessions(expires_at);
```

### Academics

```sql
CREATE TABLE classes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (name, academic_year)
);

CREATE TABLE batches (
  id SERIAL PRIMARY KEY,
  class_id INT NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  UNIQUE (class_id, name)
);

CREATE TABLE subjects (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE chapters (
  id SERIAL PRIMARY KEY,
  subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  UNIQUE (subject_id, name)
);

CREATE TABLE topics (
  id SERIAL PRIMARY KEY,
  chapter_id INT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  UNIQUE (chapter_id, name)
);

CREATE TABLE students (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  student_code TEXT NOT NULL UNIQUE,            -- generated: e.g. STU-2026-0001
  roll_no      TEXT,
  class_id     INT REFERENCES classes(id) ON DELETE SET NULL,
  batch_id     INT REFERENCES batches(id) ON DELETE SET NULL,
  admission_year INT,
  photo_path   TEXT
);
CREATE INDEX idx_students_batch ON students(batch_id);
CREATE INDEX idx_students_class ON students(class_id);

CREATE TABLE staff_profiles (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  employee_code TEXT NOT NULL UNIQUE,
  department    TEXT,
  designation   TEXT
);

CREATE TABLE staff_subject_assignments (
  staff_id   BIGINT NOT NULL REFERENCES staff_profiles(id) ON DELETE CASCADE,
  subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, subject_id)
);

CREATE TABLE staff_batch_assignments (
  staff_id BIGINT NOT NULL REFERENCES staff_profiles(id) ON DELETE CASCADE,
  batch_id INT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, batch_id)
);
```

### Question bank

```sql
CREATE TABLE questions (
  id             BIGSERIAL PRIMARY KEY,
  subject_id     INT NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
  chapter_id     INT REFERENCES chapters(id) ON DELETE SET NULL,
  topic_id       INT REFERENCES topics(id) ON DELETE SET NULL,
  type           question_type NOT NULL DEFAULT 'SINGLE_CORRECT',
  difficulty     difficulty NOT NULL DEFAULT 'MEDIUM',
  body           TEXT NOT NULL,                 -- markdown + $LaTeX$
  image_path     TEXT,
  explanation    TEXT,
  default_marks          NUMERIC(6,2) NOT NULL DEFAULT 4,
  default_negative_marks NUMERIC(6,2) NOT NULL DEFAULT 1,  -- stored POSITIVE, subtracted at scoring
  status         question_status NOT NULL DEFAULT 'DRAFT',
  version        INT NOT NULL DEFAULT 1,
  created_by     BIGINT NOT NULL REFERENCES users(id),
  reviewed_by    BIGINT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ,
  search_tsv     TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', body)) STORED
);
CREATE INDEX idx_questions_pool    ON questions(subject_id, chapter_id, difficulty, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_questions_search  ON questions USING GIN(search_tsv);

CREATE TABLE question_options (
  id          BIGSERIAL PRIMARY KEY,
  question_id BIGINT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  image_path  TEXT,
  is_correct  BOOLEAN NOT NULL DEFAULT FALSE,   -- NEVER serialized to a student pre-release
  sort_order  SMALLINT NOT NULL
);
CREATE INDEX idx_options_question ON question_options(question_id);
```

Integrity rule enforced by a trigger (and re-checked before an exam can be published): an `ACTIVE` question must have ≥ 2 options; `SINGLE_CORRECT` must have exactly 1 correct; `MULTI_CORRECT` must have ≥ 1.

### Exams and configuration

```sql
CREATE TABLE exams (
  id             BIGSERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  description    TEXT,
  type           exam_type NOT NULL DEFAULT 'FULL_LENGTH',
  instructions   TEXT,
  duration_minutes INT NOT NULL CHECK (duration_minutes > 0),
  window_start   TIMESTAMPTZ NOT NULL,
  window_end     TIMESTAMPTZ NOT NULL,
  max_attempts   SMALLINT NOT NULL DEFAULT 1 CHECK (max_attempts >= 1),
  total_questions INT NOT NULL CHECK (total_questions > 0),
  total_marks    NUMERIC(8,2) NOT NULL,
  pass_marks     NUMERIC(8,2) NOT NULL DEFAULT 0,
  default_marks          NUMERIC(6,2) NOT NULL DEFAULT 4,
  default_negative_marks NUMERIC(6,2) NOT NULL DEFAULT 1,
  multi_correct_policy   multi_correct_policy NOT NULL DEFAULT 'ALL_OR_NOTHING',
  randomize_questions BOOLEAN NOT NULL DEFAULT TRUE,
  randomize_options   BOOLEAN NOT NULL DEFAULT TRUE,
  allow_back_navigation BOOLEAN NOT NULL DEFAULT TRUE,
  result_visibility  result_visibility NOT NULL DEFAULT 'MANUAL',
  results_published_at TIMESTAMPTZ,
  show_correct_answers BOOLEAN NOT NULL DEFAULT FALSE,
  require_seb    BOOLEAN NOT NULL DEFAULT TRUE,
  seb_config_key TEXT,
  seb_browser_exam_keys TEXT[] NOT NULL DEFAULT '{}',
  status         exam_status NOT NULL DEFAULT 'DRAFT',
  created_by     BIGINT NOT NULL REFERENCES users(id),
  published_by   BIGINT REFERENCES users(id),
  published_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (window_end > window_start),
  CHECK (pass_marks <= total_marks)
);
CREATE INDEX idx_exams_window ON exams(status, window_start, window_end);

-- how the paper is composed; the randomizer draws per rule
CREATE TABLE exam_blueprint_rules (
  id          BIGSERIAL PRIMARY KEY,
  exam_id     BIGINT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  subject_id  INT NOT NULL REFERENCES subjects(id),
  chapter_id  INT REFERENCES chapters(id),      -- NULL = any chapter in the subject
  difficulty  difficulty,                        -- NULL = any difficulty
  question_count INT NOT NULL CHECK (question_count > 0),
  marks_override NUMERIC(6,2),
  negative_override NUMERIC(6,2),
  sort_order  INT NOT NULL DEFAULT 0
);

CREATE TABLE exam_assignments (
  id          BIGSERIAL PRIMARY KEY,
  exam_id     BIGINT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  target_type assignment_target NOT NULL,
  target_id   BIGINT NOT NULL,
  UNIQUE (exam_id, target_type, target_id)
);

-- resolved at publish time so eligibility is a single indexed lookup at login
CREATE TABLE exam_eligible_students (
  exam_id    BIGINT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (exam_id, student_id)
);
CREATE INDEX idx_eligible_student ON exam_eligible_students(student_id);
```

### Generated papers — the immutability core

```sql
CREATE TABLE exam_papers (
  id          BIGSERIAL PRIMARY KEY,
  exam_id     BIGINT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id  BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  attempt_no  SMALLINT NOT NULL DEFAULT 1,
  seed        BIGINT NOT NULL,              -- for reproducibility/forensics only
  total_marks NUMERIC(8,2) NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, student_id, attempt_no)
);

CREATE TABLE exam_paper_questions (
  id           BIGSERIAL PRIMARY KEY,
  paper_id     BIGINT NOT NULL REFERENCES exam_papers(id) ON DELETE CASCADE,
  position     INT NOT NULL,                     -- 1..n, the student's question number
  question_id  BIGINT NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
  marks            NUMERIC(6,2) NOT NULL,        -- frozen at generation
  negative_marks   NUMERIC(6,2) NOT NULL,        -- frozen at generation
  option_order BIGINT[] NOT NULL,                -- question_options.id in this student's order
  snapshot     JSONB NOT NULL,                   -- body, options, type, subject at generation time
  UNIQUE (paper_id, position),
  UNIQUE (paper_id, question_id)                 -- no duplicate question in one paper
);
CREATE INDEX idx_paper_questions_paper ON exam_paper_questions(paper_id, position);
```

**Why `snapshot` and frozen marks.** If a teacher fixes a typo or changes marks on a question while an exam is in progress — or six months later when a result is being re-checked — every already-generated paper must stay exactly as the student saw it. Without the snapshot, scoring and review are silently retroactive, which is a correctness bug that only surfaces during a dispute. `question_id` is kept alongside for analytics joins; `ON DELETE RESTRICT` means a question used in any paper can never be hard-deleted (soft-delete via `deleted_at` only).

### Sessions and responses

```sql
CREATE TABLE exam_sessions (
  id            BIGSERIAL PRIMARY KEY,
  exam_id       BIGINT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id    BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  paper_id      BIGINT NOT NULL UNIQUE REFERENCES exam_papers(id) ON DELETE RESTRICT,
  attempt_no    SMALLINT NOT NULL DEFAULT 1,
  status        session_status NOT NULL DEFAULT 'IN_PROGRESS',
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at       TIMESTAMPTZ NOT NULL,            -- min(started_at + duration, exam.window_end)
  extra_time_minutes INT NOT NULL DEFAULT 0,
  submitted_at  TIMESTAMPTZ,
  submitted_by  BIGINT REFERENCES users(id),     -- NULL = student, set = force-submit
  ip_address    INET,
  machine_label TEXT,
  user_agent    TEXT,
  seb_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  last_heartbeat_at TIMESTAMPTZ,
  security_event_count INT NOT NULL DEFAULT 0,
  UNIQUE (exam_id, student_id, attempt_no)
);

-- one live attempt per student across the whole system
CREATE UNIQUE INDEX uq_one_active_session
  ON exam_sessions(student_id) WHERE status = 'IN_PROGRESS';

CREATE INDEX idx_sessions_sweep ON exam_sessions(status, ends_at) WHERE status = 'IN_PROGRESS';
CREATE INDEX idx_sessions_exam  ON exam_sessions(exam_id, status);

CREATE TABLE student_responses (
  id                BIGSERIAL PRIMARY KEY,
  session_id        BIGINT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  paper_question_id BIGINT NOT NULL REFERENCES exam_paper_questions(id) ON DELETE CASCADE,
  selected_option_ids BIGINT[] NOT NULL DEFAULT '{}',
  state             response_state NOT NULL DEFAULT 'NOT_VISITED',
  revision          INT NOT NULL DEFAULT 0,      -- client-supplied monotonic; stale writes rejected
  time_spent_ms     INT NOT NULL DEFAULT 0,
  first_viewed_at   TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, paper_question_id)
);
CREATE INDEX idx_responses_session ON student_responses(session_id);

-- append-only forensic trail; never updated
CREATE TABLE response_events (
  id                BIGSERIAL PRIMARY KEY,
  session_id        BIGINT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
  paper_question_id BIGINT REFERENCES exam_paper_questions(id) ON DELETE SET NULL,
  action            TEXT NOT NULL,   -- VIEW | SELECT | CLEAR | MARK | UNMARK | SAVE_NEXT
  payload           JSONB,
  client_ts         TIMESTAMPTZ,
  server_ts         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_response_events_session ON response_events(session_id, server_ts);
```

### Results

```sql
CREATE TABLE exam_results (
  id             BIGSERIAL PRIMARY KEY,
  session_id     BIGINT NOT NULL UNIQUE REFERENCES exam_sessions(id) ON DELETE CASCADE,
  exam_id        BIGINT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id     BIGINT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  correct_count   INT NOT NULL,
  incorrect_count INT NOT NULL,
  unanswered_count INT NOT NULL,
  marks_obtained NUMERIC(8,2) NOT NULL,
  max_marks      NUMERIC(8,2) NOT NULL,
  percentage     NUMERIC(5,2) NOT NULL,
  passed         BOOLEAN NOT NULL,
  rank           INT,
  percentile     NUMERIC(5,2),
  time_taken_sec INT,
  evaluator_version TEXT NOT NULL,       -- which scoring build produced this
  evaluated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_results_exam_rank ON exam_results(exam_id, marks_obtained DESC);
CREATE INDEX idx_results_student   ON exam_results(student_id, evaluated_at DESC);

CREATE TABLE result_subject_breakdown (
  result_id   BIGINT NOT NULL REFERENCES exam_results(id) ON DELETE CASCADE,
  subject_id  INT NOT NULL REFERENCES subjects(id),
  correct_count INT NOT NULL,
  incorrect_count INT NOT NULL,
  unanswered_count INT NOT NULL,
  marks_obtained NUMERIC(8,2) NOT NULL,
  max_marks   NUMERIC(8,2) NOT NULL,
  PRIMARY KEY (result_id, subject_id)
);
```

### Security, audit, system

```sql
CREATE TABLE security_events (
  id          BIGSERIAL PRIMARY KEY,
  session_id  BIGINT REFERENCES exam_sessions(id) ON DELETE CASCADE,
  student_id  BIGINT REFERENCES students(id) ON DELETE SET NULL,
  exam_id     BIGINT REFERENCES exams(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,      -- WINDOW_BLUR | FULLSCREEN_EXIT | REFRESH | NAV_ATTEMPT |
                                  -- NETWORK_DISCONNECT | NETWORK_RECONNECT | DUPLICATE_LOGIN |
                                  -- SEB_MISSING | SEB_KEY_MISMATCH | DEVTOOLS | COPY | PASTE
  severity    event_severity NOT NULL DEFAULT 'INFO',
  details     JSONB,
  client_ts   TIMESTAMPTZ,
  server_ts   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by BIGINT REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  review_outcome TEXT             -- DISMISSED | WARNING_ISSUED | ESCALATED | VOIDED
);
CREATE INDEX idx_sec_events_session ON security_events(session_id, server_ts DESC);
CREATE INDEX idx_sec_events_review  ON security_events(exam_id, severity) WHERE reviewed_at IS NULL;

CREATE TABLE audit_logs (
  id            BIGSERIAL PRIMARY KEY,
  actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  actor_role    user_role,
  action        TEXT NOT NULL,          -- 'exam.publish', 'session.force_submit', …
  entity_type   TEXT NOT NULL,
  entity_id     TEXT,
  before        JSONB,
  after         JSONB,
  ip_address    INET,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_actor  ON audit_logs(actor_user_id, created_at DESC);

CREATE TABLE system_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_by BIGINT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE import_jobs (
  id         BIGSERIAL PRIMARY KEY,
  type       TEXT NOT NULL,            -- STUDENTS | QUESTIONS
  file_name  TEXT NOT NULL,
  status     TEXT NOT NULL,            -- PENDING | VALIDATING | DONE | FAILED
  total_rows INT NOT NULL DEFAULT 0,
  succeeded  INT NOT NULL DEFAULT 0,
  failed     INT NOT NULL DEFAULT 0,
  errors     JSONB,
  created_by BIGINT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE backups (
  id         BIGSERIAL PRIMARY KEY,
  path       TEXT NOT NULL,
  size_bytes BIGINT,
  kind       TEXT NOT NULL,            -- SCHEDULED | PRE_EXAM | MANUAL
  created_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

`audit_logs`, `response_events`, and `security_events` are append-only. Revoke UPDATE/DELETE on them from the application role; only a DBA superuser can touch them. An audit trail the app can rewrite is not an audit trail.

---

## 3. Transaction boundaries

Four operations must be single transactions, and none of them may be split across requests:

| Operation                                                                                                                            | Must be atomic because                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Start exam** — create `exam_papers` + all `exam_paper_questions` + `exam_sessions` + pre-seed `student_responses` as `NOT_VISITED` | A half-generated paper is unrecoverable. Takes the `uq_one_active_session` lock, which is what enforces single-attempt concurrency under a double-click or two tabs. |
| **Save answer** — upsert `student_responses` (guarded by `revision`) + insert `response_events`                                      | A response without its event breaks the forensic trail.                                                                                                              |
| **Submit** — set session status + evaluate + insert `exam_results` + `result_subject_breakdown`                                      | A submitted session with no result is the worst possible state during a result dispute.                                                                              |
| **Publish exam** — status change + resolve `exam_assignments` into `exam_eligible_students` + validate blueprint feasibility         | Publishing with a partially resolved roster silently locks students out.                                                                                             |

The start-exam transaction uses `SELECT … FOR UPDATE` on the student row. Concurrency behaviour (two browsers, double-click, reconnect race) is tested explicitly in Phase 5.

---

## 4. Randomization algorithm

```
startExam(exam, student):
  TX:
    assert exam.status == LIVE/PUBLISHED and now ∈ [window_start, window_end]
    assert eligible(exam, student) and attempts_used < exam.max_attempts
    if an IN_PROGRESS session exists → return it unchanged   ← reconnection path
    seed = crypto_random_u64()
    rng  = xoshiro256(seed)                    -- deterministic, reproducible from the seed
    picked = []
    for rule in exam.blueprint_rules (ordered):
        pool = questions
                 WHERE subject/chapter/difficulty match rule
                   AND status = ACTIVE AND deleted_at IS NULL
                   AND id NOT IN picked
        if len(pool) < rule.question_count: ABORT  -- caught at publish, re-checked here
        picked += rng.sample(pool, rule.question_count)
    if exam.randomize_questions: rng.shuffle(picked)
    for i, q in enumerate(picked, start=1):
        order = q.option_ids
        if exam.randomize_options: order = rng.shuffle(order)
        insert exam_paper_questions(position=i, marks=rule_or_exam_or_question_marks,
                                    option_order=order, snapshot=freeze(q))
    insert exam_session(ends_at = min(now + duration, exam.window_end))
    pre-seed student_responses(NOT_VISITED) for every paper question
```

Three properties this guarantees, each with a test in Phase 4:

- **No duplicates** — `picked` exclusion plus the `UNIQUE (paper_id, question_id)` constraint as a backstop.
- **Fairness** — every student's paper satisfies the same blueprint, so difficulty and subject distribution are identical even though the questions differ.
- **Stability** — the reconnection path returns the existing session _before_ any generation code runs. A refresh can never produce a new paper.

Blueprint feasibility (`pool size ≥ requested count` for every rule, accounting for overlap between rules) is validated at **publish** time so the failure surfaces to the creator, not to a student at 9:00 AM.

---

## 5. Scoring

Pure functions in `packages/shared/src/scoring`, imported by the API. Shared so the review screen and the evaluator can never diverge; the functions are side-effect free and property-tested.

```
score(paperQuestion, response, policy):
  if response.selected is empty            → UNANSWERED, 0
  correctSet = snapshot.correct_option_ids
  if type == SINGLE_CORRECT:
      selected == correctSet ? +marks : −negative_marks
  if type == MULTI_CORRECT:
      ALL_OR_NOTHING : selected == correctSet ? +marks : −negative_marks
      PARTIAL_CREDIT : any wrong option selected → −negative_marks
                       else marks × (|selected| / |correctSet|)
```

Negative marks are stored as positive numbers and subtracted. Unanswered is always 0 — never negative. `evaluator_version` is stamped on every result so a scoring change is traceable and a re-evaluation is auditable.

---

## 6. Backup & recovery

- Nightly `pg_dump -Fc` to `./backups`, 14-day retention.
- Automatic **pre-exam backup** when any exam transitions to LIVE.
- Manual backup/restore from the Admin → System screen, every invocation audited.
- Restore is a documented, _rehearsed_ procedure in `docs/deployment.md` — a backup nobody has ever restored is not a backup. Phase 9 includes one restore drill.
