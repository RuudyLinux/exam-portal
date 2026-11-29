-- One-time setup of the disposable integration-test database.
--
-- Run as the PostgreSQL superuser (the app role exam_app deliberately cannot
-- create databases):
--
--   psql -U postgres -h localhost -f scripts/create-test-db.sql
--
-- exam_app owns it, exactly as it owns the development database, so the
-- append-only REVOKEs in the migrations apply the same way. The test run itself
-- applies migrations and seeds roles and permissions.

SELECT 'CREATE DATABASE exam_test OWNER exam_app'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'exam_test')
\gexec
