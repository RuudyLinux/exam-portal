-- Evidence must block deletion, not be swept away by it.
--
-- response_events and security_events are append-only: the app role has no
-- DELETE (and, for response_events, no UPDATE). A foreign key that CASCADEs or
-- SETs NULL into them can therefore never succeed, because Postgres checks the
-- privilege even when no rows match, so deleting any exam failed with a
-- permission error. RESTRICT is also the right meaning: an exam or session that
-- has recorded history is not deletable, and one without history is.
ALTER TABLE "response_events"
  DROP CONSTRAINT "response_events_session_id_fkey",
  DROP CONSTRAINT "response_events_paper_question_id_fkey",
  ADD CONSTRAINT "response_events_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "exam_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "response_events_paper_question_id_fkey"
    FOREIGN KEY ("paper_question_id") REFERENCES "exam_paper_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "security_events"
  DROP CONSTRAINT "security_events_session_id_fkey",
  DROP CONSTRAINT "security_events_exam_id_fkey",
  ADD CONSTRAINT "security_events_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "exam_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "security_events_exam_id_fkey"
    FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
