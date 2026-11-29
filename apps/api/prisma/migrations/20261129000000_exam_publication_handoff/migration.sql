-- Exam publication handoff.
--
-- Staff prepare, schedule and submit an exam; only an Admin publishes it, and
-- only the exact version that was submitted. Each submitted version is kept in
-- exam_submissions with a canonical snapshot and its sha256 fingerprint.
--
-- Additive: no existing exam changes status, and exams published before this
-- migration simply have no submission history.

-- ── Statuses ────────────────────────────────────────────────────────────────
-- Placed to match the Prisma enum order. Neither value is used below, so adding
-- them inside the migration's transaction is safe (PostgreSQL 12+).
ALTER TYPE "exam_status" ADD VALUE IF NOT EXISTS 'READY_FOR_PUBLICATION' AFTER 'DRAFT';
ALTER TYPE "exam_status" ADD VALUE IF NOT EXISTS 'REJECTED' AFTER 'CANCELLED';

CREATE TYPE "submission_outcome" AS ENUM ('PENDING', 'PUBLISHED', 'RETURNED', 'REJECTED', 'INVALIDATED');

-- ── Submission history ─────────────────────────────────────────────────────
CREATE TABLE "exam_submissions" (
    "id" BIGSERIAL NOT NULL,
    "exam_id" BIGINT NOT NULL,
    "version" INTEGER NOT NULL,
    "submitted_by" BIGINT,
    "submitted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "outcome" "submission_outcome" NOT NULL DEFAULT 'PENDING',
    "decided_by" BIGINT,
    "decided_at" TIMESTAMPTZ,
    "decision_note" TEXT,

    CONSTRAINT "exam_submissions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_submissions_version_positive" CHECK ("version" >= 1),
    CONSTRAINT "exam_submissions_fingerprint_hex" CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
    -- A return or a rejection always tells the author why.
    CONSTRAINT "exam_submissions_note_required" CHECK (
        "outcome" NOT IN ('RETURNED', 'REJECTED')
        OR length(btrim(coalesce("decision_note", ''))) >= 10
    ),
    -- A decided submission records who decided and when.
    CONSTRAINT "exam_submissions_decision_recorded" CHECK (
        "outcome" = 'PENDING' OR "decided_at" IS NOT NULL
    )
);

CREATE UNIQUE INDEX "exam_submissions_exam_id_version_key" ON "exam_submissions"("exam_id", "version");
CREATE INDEX "exam_submissions_outcome_submitted_at_idx" ON "exam_submissions"("outcome", "submitted_at");
-- At most one submission awaiting a decision per exam.
CREATE UNIQUE INDEX "exam_submissions_one_pending" ON "exam_submissions"("exam_id") WHERE "outcome" = 'PENDING';

ALTER TABLE "exam_submissions" ADD CONSTRAINT "exam_submissions_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "exam_submissions" ADD CONSTRAINT "exam_submissions_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "exam_submissions" ADD CONSTRAINT "exam_submissions_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── exam.publish becomes admin-only ────────────────────────────────────────
-- Record every staff grant being removed, then remove it. Admin rows untouched.
INSERT INTO "audit_logs" ("actor_user_id", "actor_role", "action", "entity_type", "entity_id", "before", "after")
SELECT NULL, NULL, 'rbac.revoke.migration', 'user', up."user_id"::text,
       jsonb_build_object('permission', 'exam.publish', 'granted', up."granted",
                          'granted_by', up."granted_by", 'granted_at', up."granted_at"),
       jsonb_build_object('permission', 'exam.publish', 'reason',
                          'exam.publish is admin-only (20261129000000_exam_publication_handoff)')
FROM "user_permissions" up
JOIN "permissions" p ON p."id" = up."permission_id"
JOIN "users" u ON u."id" = up."user_id"
WHERE p."code" = 'exam.publish' AND u."role" = 'STAFF';

DELETE FROM "user_permissions" up
USING "permissions" p, "users" u
WHERE p."id" = up."permission_id" AND u."id" = up."user_id"
  AND p."code" = 'exam.publish' AND u."role" = 'STAFF';

-- Should never exist (exam.publish was never a staff baseline), removed if it does.
DELETE FROM "role_permissions" rp
USING "permissions" p, "roles" r
WHERE p."id" = rp."permission_id" AND r."id" = rp."role_id"
  AND p."code" = 'exam.publish' AND r."code" = 'STAFF';

-- ── History is kept ────────────────────────────────────────────────────────
-- Same pattern as security_events: UPDATE stays (the decision is written onto
-- the row), DELETE and TRUNCATE are revoked from the app role.
DO $$
DECLARE
  app_role text := current_user;
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON TABLE exam_submissions FROM %I', app_role);
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Could not revoke exam_submissions grants; run as the database owner.';
END $$;
