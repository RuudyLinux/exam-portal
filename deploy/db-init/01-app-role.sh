#!/bin/sh
# Runs once, when the database volume is first created.
#
# Creates the application's database role as an ordinary, NON-superuser role that
# owns its own database. This is load-bearing, not tidiness: the append-only
# protections on audit_logs, response_events and security_events are REVOKEs, and
# a superuser ignores them. If the application connected as the container's
# POSTGRES_USER (a superuser) those tables could be rewritten and nobody would
# know. See apps/api/prisma/migrations/*_invariants.
set -eu

: "${APP_DB_USER:?APP_DB_USER is required}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD is required}"
: "${APP_DB_NAME:?APP_DB_NAME is required}"

# psql variables keep the password out of the SQL text and out of shell quoting.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v app_user="$APP_DB_USER" -v app_password="$APP_DB_PASSWORD" -v app_db="$APP_DB_NAME" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', :'app_user', :'app_password')
\gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'app_db', :'app_user')
\gexec
SQL
