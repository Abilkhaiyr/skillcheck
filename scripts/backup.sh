#!/usr/bin/env bash
# Резервная копия базы через pg_dump.
# Запуск из папки проекта (Git Bash на Windows, Linux, macOS):  bash scripts/backup.sh
# Восстановление:  psql "$DATABASE_URL" -f backups/имя_файла.sql

# Останавливаемся при любой ошибке, пустой переменной или сбое в цепочке команд
set -euo pipefail

# Переходим в корень проекта, откуда бы скрипт ни запустили
cd "$(dirname "$0")/.."

# Берём DATABASE_URL из окружения, а если её нет — из файла .env
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -n 1 | cut -d '=' -f 2- | tr -d '\r')"
fi
if [ -z "${DATABASE_URL:-}" ]; then
  echo "Не задан DATABASE_URL" >&2
  exit 1
fi

# pg_dump берём из PATH; на Windows его там может не быть — тогда ищем в папке PostgreSQL
PG_DUMP="$(command -v pg_dump || ls -d "/c/Program Files/PostgreSQL/"*/bin/pg_dump.exe 2>/dev/null | tail -n 1 || true)"
if [ -z "$PG_DUMP" ]; then
  echo "pg_dump не найден" >&2
  exit 1
fi

mkdir -p backups
FILE="backups/skillcheck_$(date +%Y-%m-%d_%H-%M-%S).sql"

# --no-owner: дамп восстановится и под другим пользователем БД
# --clean --if-exists: при восстановлении старые таблицы заменяются
"$PG_DUMP" --no-owner --clean --if-exists --file="$FILE" "$DATABASE_URL"

echo "Готово: $FILE"
