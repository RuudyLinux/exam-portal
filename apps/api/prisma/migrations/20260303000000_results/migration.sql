-- Results: manual adjustment, re-evaluation history and answer-key corrections.

-- marks_obtained stays the single number everything reads. It is always
-- raw score + adjustment_marks, so a re-evaluation recomputes the raw score
-- without silently erasing a human decision, and the adjustment is visible on its own.
ALTER TABLE "exam_results"
  ADD COLUMN "adjustment_marks" DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

-- Every change to a stored result: who, why, and what it was before and after.
-- Append-only, like the other evidence tables.
CREATE TABLE "result_history" (
  "id"              BIGSERIAL PRIMARY KEY,
  "result_id"       BIGINT NOT NULL,
  "kind"            TEXT NOT NULL,
  "reason"          TEXT NOT NULL,
  "marks_before"    DECIMAL(8,2) NOT NULL,
  "marks_after"     DECIMAL(8,2) NOT NULL,
  "evaluator_version" TEXT NOT NULL,
  "changed_by"      BIGINT NOT NULL,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "result_history_kind_check" CHECK ("kind" IN ('ADJUST', 'REEVALUATE')),
  CONSTRAINT "result_history_result_id_fkey"
    FOREIGN KEY ("result_id") REFERENCES "exam_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "result_history_changed_by_fkey"
    FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "result_history_result_id_idx" ON "result_history"("result_id");

-- A corrected answer key for one question in one exam, applied by re-evaluation.
-- Papers keep the key they were generated with; a correction is an explicit,
-- attributed override on top, not an edit of history.
CREATE TABLE "exam_key_overrides" (
  "id"                 BIGSERIAL PRIMARY KEY,
  "exam_id"            BIGINT NOT NULL,
  "question_id"        BIGINT NOT NULL,
  "correct_option_ids" BIGINT[] NOT NULL,
  "reason"             TEXT NOT NULL,
  "created_by"         BIGINT NOT NULL,
  "created_at"         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "exam_key_overrides_nonempty" CHECK (cardinality("correct_option_ids") >= 1),
  CONSTRAINT "exam_key_overrides_exam_id_fkey"
    FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "exam_key_overrides_question_id_fkey"
    FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "exam_key_overrides_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "exam_key_overrides_unique" UNIQUE ("exam_id", "question_id")
);

DO $$
DECLARE
  app_role text := current_user;
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE result_history FROM %I', app_role);
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Could not revoke append-only grants; run as the database owner.';
END $$;
