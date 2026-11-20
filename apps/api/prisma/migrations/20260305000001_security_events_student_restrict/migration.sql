-- A student's recorded events must never be detached from them. The old
-- ON DELETE SET NULL would rewrite student_id when a student row is removed,
-- which is exactly the edit the narrowed grant above forbids. Students are
-- retired (deleted_at), never removed; RESTRICT makes that the only option.
ALTER TABLE "security_events"
  DROP CONSTRAINT "security_events_student_id_fkey",
  ADD CONSTRAINT "security_events_student_id_fkey"
    FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
