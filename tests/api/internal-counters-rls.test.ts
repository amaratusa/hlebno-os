import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db";

const url = process.env.TEST_DATABASE_URL;
const local = url && (() => {
  const target = new URL(url);
  return ["127.0.0.1", "localhost"].includes(target.hostname) && target.pathname.startsWith("/test");
})();

describe("служебные счётчики", () => {
  it("миграция включает RLS для обеих таблиц, владелец базы сохраняет серверный доступ", async () => {
    const rows = await db.$queryRaw<{ name: string; enabled: boolean }[]>`
      SELECT c.relname AS name, c.relrowsecurity AS enabled FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('SkuCounter', 'RateLimitBucket')
      ORDER BY name
    `;
    expect(rows).toEqual([{ name: "RateLimitBucket", enabled: true }, { name: "SkuCounter", enabled: true }]);
    expect(await db.rateLimitBucket.count()).toBeGreaterThanOrEqual(0);
    expect(await db.skuCounter.count()).toBeGreaterThanOrEqual(0);
  });

  it.skipIf(!local)("в локальной PostgreSQL снимает прежние гранты внешних ролей и сохраняет права серверной роли", async () => {
    const client = new Client({ connectionString: url });
    await client.connect();
    await client.query("BEGIN");
    try {
      await client.query('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE ROLE hlebno_app NOLOGIN');
      await client.query('GRANT ALL ON public."SkuCounter", public."RateLimitBucket" TO anon, authenticated, service_role');
      const migration = await readFile(new URL("../../prisma/migrations/20261204064000_internal_counters_rls/migration.sql", import.meta.url), "utf8");
      await client.query(migration);
      const external = await client.query(`
        SELECT r.rolname AS name, has_table_privilege(r.rolname, 'public."SkuCounter"', 'SELECT') AS read_sku,
          has_table_privilege(r.rolname, 'public."RateLimitBucket"', 'UPDATE') AS update_limit
        FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated', 'service_role') ORDER BY r.rolname
      `);
      expect(external.rows).toEqual([
        { name: "anon", read_sku: false, update_limit: false },
        { name: "authenticated", read_sku: false, update_limit: false },
        { name: "service_role", read_sku: false, update_limit: false },
      ]);
      const server = await client.query(`
        SELECT has_table_privilege('hlebno_app', 'public."SkuCounter"', 'UPDATE') AS sku,
               has_table_privilege('hlebno_app', 'public."RateLimitBucket"', 'INSERT') AS limits,
               (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND policyname = 'hlebno_server_counter') AS policies
      `);
      expect(server.rows[0]).toEqual({ sku: true, limits: true, policies: 2 });
    } finally {
      await client.query("ROLLBACK");
      await client.end();
    }
  });
});
