#!/usr/bin/env bash
# Восстановление дампа в УКАЗАННУЮ базу. Существующие объекты будут заменены.
# Использование: scripts/restore.sh <файл.dump> <postgresql://.../база>
# Для проверки копий восстанавливайте в отдельную пустую базу, а не в рабочую.
set -euo pipefail
FILE="${1:?Укажите файл дампа}"
TARGET="${2:?Укажите строку подключения целевой базы}"
TARGET="${TARGET%%\?*}"
echo "Восстановление $FILE в $TARGET"
read -r -p "Объекты в целевой базе будут перезаписаны. Продолжить? (yes/no) " ans
[ "$ans" = "yes" ] || { echo "Отменено"; exit 1; }
pg_restore --clean --if-exists --no-owner --dbname "$TARGET" "$FILE"
echo "Готово. Файлы восстановите из uploads-*.tar.gz в каталог UPLOAD_DIR."
