#!/bin/sh
# Restores a backup into a running compose install. DESTRUCTIVE: replaces every
# record in the system.
#
#   ./scripts/restore.sh backups/exam_portal_20261120T020000Z_NIGHTLY.dump
#
# It stops the API first, so nobody is writing during the restore, takes a safety
# backup of the current state, restores in a single transaction (a failed restore
# changes nothing), then starts the API again.
set -eu
cd "$(dirname "$0")/.."
FILE="${1:?usage: restore.sh <path to .dump>}"
[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }
[ -f .env ] && . ./.env

echo "This will REPLACE ALL DATA with the contents of: $FILE"
printf "Type RESTORE to continue: "
read -r answer
[ "$answer" = "RESTORE" ] || { echo "Cancelled."; exit 1; }

./scripts/backup.sh   # safety copy of what is about to be replaced

docker compose stop api
docker compose exec -T db sh -c \
  "PGPASSWORD='${POSTGRES_PASSWORD}' pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error -U '${POSTGRES_USER:-exam_app}' -d '${POSTGRES_DB:-exam_portal}'" \
  < "$FILE"
docker compose start api
echo "Restored from $FILE"
