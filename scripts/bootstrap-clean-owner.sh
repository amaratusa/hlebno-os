#!/usr/bin/env bash
# Run from the repository root in an interactive terminal. No values are written to files.
set +x
set -euo pipefail

if [[ ! -t 0 || ! -t 1 ]]; then
  printf '%s\n' 'Откройте интерактивный терминал: ввод секретов должен быть скрыт.' >&2
  exit 1
fi
if [[ ! -f prisma/bootstrap-clean-owner.ts || ! -x ./node_modules/.bin/prisma ]]; then
  printf '%s\n' 'Откройте папку репозитория и установите зависимости: npm ci.' >&2
  exit 1
fi

trap 'unset DATABASE_URL BOOTSTRAP_EXPECTED_DATABASE BOOTSTRAP_OWNER_EMAIL BOOTSTRAP_OWNER_PASSWORD repeat' EXIT
unset DATABASE_URL BOOTSTRAP_EXPECTED_DATABASE BOOTSTRAP_OWNER_EMAIL BOOTSTRAP_OWNER_PASSWORD
printf '%s\n' 'Используйте только новую базу hlebno-os-production-clean, не общую базу сайта.'
IFS= read -r -p 'Адрес и имя новой базы без пароля (формат HOST/DATABASE): ' BOOTSTRAP_EXPECTED_DATABASE
IFS= read -r -s -p 'Строка прямого подключения новой базы (ввод скрыт): ' DATABASE_URL
printf '\n'
export DATABASE_URL BOOTSTRAP_EXPECTED_DATABASE
node --input-type=module <<'JS'
import pg from "pg";
let c;
try {
  const u = new URL(process.env.DATABASE_URL);
  if (!["postgresql:", "postgres:"].includes(u.protocol) ||
    !u.hostname.endsWith(".neon.tech") || u.hostname.includes("-pooler") ||
    u.host + u.pathname !== process.env.BOOTSTRAP_EXPECTED_DATABASE ||
    !["require", "verify-ca", "verify-full"].includes(u.searchParams.get("sslmode") ?? "")) {
    throw new Error("Проверьте прямой адрес новой Neon-базы и SSL. Подключение отклонено.");
  }
  c = new pg.Client({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000});
  await c.connect();
  const r = await c.query("SELECT count(*)::int AS tables FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
  if (r.rows[0].tables !== 0) throw new Error("В базе уже есть таблицы. Миграция остановлена, ничего не изменено.");
  console.log("Подключились к указанной пустой базе. Таблиц приложения пока нет.");
} catch (e) {
  console.error(e instanceof Error && !("code" in e) ? e.message.split("\n")[0] : "Проверка базы не прошла. Ничего не изменено.");
  process.exitCode = 1;
} finally {
  await c?.end().catch(() => undefined);
}
JS
IFS= read -r -p 'Email собственника: ' BOOTSTRAP_OWNER_EMAIL
IFS= read -r -s -p 'Новый пароль собственника (от 14 символов, буквы и цифры): ' BOOTSTRAP_OWNER_PASSWORD
printf '\n'
IFS= read -r -s -p 'Повтори пароль: ' repeat
printf '\n'
if [[ "$BOOTSTRAP_OWNER_PASSWORD" != "$repeat" || "${#BOOTSTRAP_OWNER_PASSWORD}" -lt 14 ]]; then
  printf '%s\n' 'Пароли не совпадают или пароль слишком короткий. Ничего не изменено.' >&2
  exit 1
fi
unset repeat
export BOOTSTRAP_OWNER_EMAIL BOOTSTRAP_OWNER_PASSWORD
node --import tsx --input-type=commonjs <<'JS'
const {passwordProblems} = require("./src/server/auth/password.ts");
const p=process.env.BOOTSTRAP_OWNER_PASSWORD ?? "";
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.BOOTSTRAP_OWNER_EMAIL?.trim() ?? "") ||
    Buffer.byteLength(p, "utf8")>72 || passwordProblems(p)) {
  console.error("Проверьте email и пароль (не менее 14 символов, буквы и цифры; максимум 72 байта). Ничего не изменено.");
  process.exitCode=1;
}
JS
( unset BOOTSTRAP_OWNER_PASSWORD; ./node_modules/.bin/prisma migrate deploy )
node --import tsx prisma/bootstrap-clean-owner.ts
