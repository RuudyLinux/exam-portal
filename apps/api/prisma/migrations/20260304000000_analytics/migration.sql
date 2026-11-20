-- Leaderboard visibility for students, and background export jobs.

-- Off by default: a student seeing classmates' names and positions is a decision
-- the examiner makes per exam (docs/03: "view rank / leaderboard - if enabled").
ALTER TABLE "exams" ADD COLUMN "show_leaderboard" BOOLEAN NOT NULL DEFAULT false;

-- A report being built in the background. The request returns at once with the
-- job's id and the client polls it, so building a large report never ties up the
-- request that asked for it.
CREATE TABLE "export_jobs" (
  "id"           BIGSERIAL PRIMARY KEY,
  "kind"         TEXT NOT NULL,
  "format"       TEXT NOT NULL,
  "exam_id"      BIGINT,
  "status"       TEXT NOT NULL DEFAULT 'PENDING',
  "file_name"    TEXT,
  "file_path"    TEXT,
  "size_bytes"   BIGINT,
  "error"        TEXT,
  "created_by"   BIGINT NOT NULL,
  "created_at"   TIMESTAMPTZ NOT NULL DEFAULT now(),
  "started_at"   TIMESTAMPTZ,
  "completed_at" TIMESTAMPTZ,
  "expires_at"   TIMESTAMPTZ,
  CONSTRAINT "export_jobs_status_check" CHECK ("status" IN ('PENDING', 'RUNNING', 'DONE', 'FAILED')),
  CONSTRAINT "export_jobs_format_check" CHECK ("format" IN ('PDF', 'XLSX', 'CSV')),
  CONSTRAINT "export_jobs_exam_id_fkey"
    FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "export_jobs_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "export_jobs_created_by_idx" ON "export_jobs"("created_by", "created_at" DESC);
CREATE INDEX "export_jobs_status_idx" ON "export_jobs"("status");
