#!/usr/bin/env bash
# Резервная копия: дамп PostgreSQL + архив загруженных файлов.
# Использование: scripts/backup.sh [каталог]   (по умолчанию ./backups)
# Требует DATABASE_URL и UPLOAD_DIR (читаются из .env, если есть).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${DATABASE_URL:?DATABASE_URL не задан}"
OUT="${1:-./backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"
DB_URL="${DATABASE_URL%%\?*}"   # pg_dump не понимает ?schema=
pg_dump --format=custom --no-owner --file "$OUT/hlebno_os-$STAMP.dump" "$DB_URL"
if [ -d "${UPLOAD_DIR:-./storage/uploads}" ]; then
  tar -czf "$OUT/uploads-$STAMP.tar.gz" -C "$(dirname "${UPLOAD_DIR:-./storage/uploads}")" "$(basename "${UPLOAD_DIR:-./storage/uploads}")"
fi
echo "Готово: $OUT/hlebno_os-$STAMP.dump"
echo "Храните копии вне сервера и проверяйте восстановление (scripts/restore.sh) на отдельной базе."
