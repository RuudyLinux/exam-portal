-- Security events are evidence. The review workflow only ever writes who looked
-- at an event and what they decided, so that is all the application role may
-- change. Before this, the role could UPDATE every column (including type,
-- severity, details and timestamps), which let a bug or an injected statement
-- rewrite what a student was recorded doing.
--
-- DELETE and TRUNCATE were already revoked (20260101000001_invariants).
DO $$
DECLARE
  app_role text := current_user;
BEGIN
  EXECUTE format('REVOKE UPDATE ON TABLE security_events FROM %I', app_role);
  EXECUTE format(
    'GRANT UPDATE (reviewed_by, reviewed_at, review_outcome, review_note) ON TABLE security_events TO %I',
    app_role
  );
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Could not narrow security_events grants; run as the database owner.';
END $$;
