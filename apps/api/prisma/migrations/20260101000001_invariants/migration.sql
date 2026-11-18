-- Constraints Prisma cannot express. See prisma/README.md and docs/02-database.md.

-- ───────────────────────────────────────────────────────────────────────────
-- One live attempt per student, enforced by the database.
--
-- Application logic cannot be trusted here: a double-click, two browser tabs, or
-- a reconnect race all hit startExam concurrently. A partial unique index makes
-- the second insert fail at commit regardless of what the application does.
-- ───────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX "uq_one_active_session"
  ON "exam_sessions" ("student_id")
  WHERE "status" = 'IN_PROGRESS';

-- ───────────────────────────────────────────────────────────────────────────
-- Value constraints the schema language cannot carry.
-- ───────────────────────────────────────────────────────────────────────────
ALTER TABLE "exams"
  ADD CONSTRAINT "exams_window_order"     CHECK ("window_end" > "window_start"),
  ADD CONSTRAINT "exams_duration_positive" CHECK ("duration_minutes" > 0),
  ADD CONSTRAINT "exams_questions_positive" CHECK ("total_questions" > 0),
  ADD CONSTRAINT "exams_attempts_positive" CHECK ("max_attempts" >= 1),
  ADD CONSTRAINT "exams_pass_within_total" CHECK ("pass_marks" <= "total_marks"),
  -- Negative marks are stored positive and subtracted at scoring time. A negative
  -- value here would silently award marks for a wrong answer.
  ADD CONSTRAINT "exams_negative_marks_positive" CHECK ("default_negative_marks" >= 0);

ALTER TABLE "questions"
  ADD CONSTRAINT "questions_negative_marks_positive" CHECK ("default_negative_marks" >= 0),
  ADD CONSTRAINT "questions_marks_positive" CHECK ("default_marks" > 0);

ALTER TABLE "exam_paper_questions"
  ADD CONSTRAINT "paper_questions_position_positive" CHECK ("position" > 0),
  ADD CONSTRAINT "paper_questions_negative_positive" CHECK ("negative_marks" >= 0);

ALTER TABLE "exam_blueprint_rules"
  ADD CONSTRAINT "blueprint_count_positive" CHECK ("question_count" > 0);

ALTER TABLE "exam_sessions"
  ADD CONSTRAINT "sessions_ends_after_start" CHECK ("ends_at" > "started_at"),
  ADD CONSTRAINT "sessions_extra_time_positive" CHECK ("extra_time_minutes" >= 0);

-- ───────────────────────────────────────────────────────────────────────────
-- Append-only tables.
--
-- An audit trail the application can rewrite is not an audit trail. The app role
-- may INSERT and SELECT; only a superuser can alter history.
--
-- POSTGRES_USER from .env must be substituted below at install time. The
-- deployment script runs this; see docs/deployment.md.
-- ───────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  app_role text := current_user;
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM %I', app_role);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE response_events FROM %I', app_role);
  -- security_events keeps UPDATE: the review workflow writes reviewed_by /
  -- review_note onto the existing row. DELETE is still revoked.
  EXECUTE format('REVOKE DELETE, TRUNCATE ON TABLE security_events FROM %I', app_role);
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Could not revoke append-only grants; run as the database owner.';
END $$;
