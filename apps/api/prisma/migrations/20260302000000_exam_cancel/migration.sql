-- Why and when an exam was cancelled, kept on the exam itself so the reason is
-- visible without joining the audit log.
ALTER TABLE "exams"
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMPTZ;
