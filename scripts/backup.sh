#!/bin/sh
# Takes a backup of a running compose install, into ./backups, in the same naming
# scheme the application uses, so the System screen lists it.
#
#   ./scripts/backup.sh            (run from the repository root)
#
# The application takes its own nightly and pre-exam backups. This is for taking
# one by hand when the web interface is not available.
set -eu
cd "$(dirname "$0")/.."
[ -f .env ] && . ./.env
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
FILE="exam_portal_${STAMP}_MANUAL.dump"
mkdir -p backups

docker compose exec -T db sh -c \
  "PGPASSWORD='${POSTGRES_PASSWORD}' pg_dump --format=custom --no-owner -U '${POSTGRES_USER:-exam_app}' -d '${POSTGRES_DB:-exam_portal}'" \
  > "backups/${FILE}.part"

# A dump that cannot be listed cannot be restored.
docker compose exec -T db pg_restore --list < "backups/${FILE}.part" | grep -q "TABLE DATA" \
  || { rm -f "backups/${FILE}.part"; echo "Backup failed verification" >&2; exit 1; }

mv "backups/${FILE}.part" "backups/${FILE}"
echo "Backup written: backups/${FILE}"
