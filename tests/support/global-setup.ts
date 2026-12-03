import { execSync } from "node:child_process";
import "dotenv/config";

/**
 * Применяет миграции к отдельной тестовой базе и заполняет справочники (seed идемпотентен).
 * База не очищается: тесты используют уникальные имена и не зависят от данных прошлых запусков.
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL не задан");
  if (url === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL совпадает с DATABASE_URL — отказ, чтобы не стереть рабочие данные");
  const env = {
    ...process.env,
    DATABASE_URL: url,
    SEED_ADMIN_EMAIL: "owner@test.local",
    SEED_ADMIN_PASSWORD: "Owner-Test-Pass-1",
    SEED_ADMIN_NAME: "Тестовый собственник",
    SEED_ADMIN_ROLE: "OWNER",
  };
  execSync("npx prisma migrate deploy", { env, stdio: "pipe" });
  execSync("node --import tsx prisma/seed.ts", { env, stdio: "pipe" });
}
