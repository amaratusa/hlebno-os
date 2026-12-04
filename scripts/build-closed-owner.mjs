import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const target = "ep-summer-scene-bhxbanna.c-10.eu-central-1.aws.neon.tech";
const migration = "20261204114500_telegram_purchase_approvals";
const { env } = process;
const release = env.HLEBNO_OWNER_RELEASE === "1" && env.VERCEL_ENV === "production" && env.DEMO_MODE === "0";
function stop(message) {
  console.error("Closed Hlebno OS: " + message);
  process.exit(1);
}
if (!release) stop("wrong deployment target; nothing was changed");

const build = () => execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit" });
let direct, runtime;
try {
  direct = new URL(env.DATABASE_URL_UNPOOLED);
  runtime = new URL(env.DATABASE_URL);
} catch {
  stop("database URLs absent or invalid; nothing was changed");
}
const verifiedUrl = (u, host) => ["postgresql:", "postgres:"].includes(u.protocol) &&
  u.hostname === host && u.pathname === "/neondb" && (!u.port || u.port === "5432") &&
  ["require", "verify-ca", "verify-full"].includes(u.searchParams.get("sslmode"));
if (!verifiedUrl(direct, target) || !(verifiedUrl(runtime, target) ||
    verifiedUrl(runtime, target.replace(".c-10.", "-pooler.c-10.")))) {
  stop("database identity mismatch; nothing was changed");
}
const client = new pg.Client({ connectionString: direct.href, connectionTimeoutMillis: 10_000 });
const expected = new Map();
const tables = ["TelegramLink", "TelegramPairCode", "TelegramPurchaseNotice"];
let pending;
try {
  for (const item of await readdir("prisma/migrations", { withFileTypes: true })) {
    if (item.isDirectory()) expected.set(item.name, createHash("sha256").update(await readFile("prisma/migrations/" + item.name + "/migration.sql")).digest("hex"));
  }
  if (!expected.has(migration)) throw new Error();
  await client.connect();
  const state = await client.query("SELECT current_database() AS db, EXISTS (SELECT 1 FROM public.\"User\" WHERE role::text = 'OWNER') AS has_owner");
  if (state.rows[0].db !== "neondb" || !state.rows[0].has_owner) throw new Error();
  const history = await client.query("SELECT migration_name, checksum, finished_at FROM public.\"_prisma_migrations\" WHERE rolled_back_at IS NULL");
  const seen = new Set();
  for (const row of history.rows) {
    if (!row.finished_at || seen.has(row.migration_name) || expected.get(row.migration_name) !== row.checksum) throw new Error();
    seen.add(row.migration_name);
  }
  const missing = [...expected.keys()].filter((name) => !seen.has(name));
  pending = missing.length > 0;
  if (pending && (missing.length !== 1 || missing[0] !== migration)) throw new Error();
  const checkTables = await client.query("SELECT relname, relrowsecurity FROM pg_class JOIN pg_namespace n ON relnamespace = n.oid WHERE n.nspname = 'public' AND relname::text = ANY($1::text[])", [tables]);
  if (pending ? checkTables.rowCount !== 0 : checkTables.rowCount !== tables.length || checkTables.rows.some((r) => !r.relrowsecurity)) throw new Error();
  console.log(pending ? "Closed Hlebno OS: verified existing schema; only additive Telegram migration pending." :
    "Closed Hlebno OS: verified existing schema and Telegram table protection.");
} catch {
  process.exitCode = 1;
  console.error("Closed Hlebno OS: migration history, owner or table protection did not match; stopped before changes.");
} finally {
  await client.end().catch(() => undefined);
}
if (process.exitCode) process.exit(process.exitCode);
build();
if (pending) {
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "pipe", env: { ...env, DATABASE_URL: direct.href } });
    console.log("Closed Hlebno OS: additive Telegram migration applied after successful build.");
  } catch {
    stop("Prisma did not confirm the Telegram migration; release stopped");
  }
}
