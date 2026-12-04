/** One isolated, synthetic integration stage; never use a regular DB. */
import { execFileSync } from "node:child_process";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

function checkStage() {
  const project = "weathered-grass-04685299";
  if (process.env.NEON_PROJECT_ID !== project || process.env.HLEBNO_TG_EXPECTED_NEON_PROJECT !== project ||
      !process.env.VERCEL_URL?.startsWith("hlebno-telegram-check-") ||
      process.env.VERCEL_ENV !== "production") throw new Error("guard");
  const direct = new URL(process.env.DATABASE_URL_UNPOOLED ?? "");
  const pooled = new URL(process.env.DATABASE_URL ?? "");
  if (!direct.hostname.endsWith(".neon.tech") || direct.hostname.includes("-pooler.") ||
      direct.hostname !== process.env.PGHOST_UNPOOLED ||
      pooled.hostname.replace("-pooler.", ".") !== direct.hostname ||
      direct.pathname !== "/neondb" || pooled.pathname !== direct.pathname ||
      direct.hostname.startsWith("ep-summer-scene-bhxbanna") ||
      !["require", "verify-ca", "verify-full"].includes(direct.searchParams.get("sslmode") ?? "")) throw new Error("db guard");
  if (process.env.SEED_ADMIN_EMAIL !== "telegram-owner@hlebno.test" ||
      !/^[a-f0-9]{28}a9$/.test(process.env.SEED_ADMIN_PASSWORD ?? "")) throw new Error("fixture guard");
  return direct.href;
}

async function run() {
  let step = "guards";
  let db: PrismaClient | undefined;
  try {
    const direct = checkStage();
    step = "prisma migrate";
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: direct }, timeout: 75_000, stdio: "pipe",
    });
    step = "build test fixtures";
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: direct }) });
    const email = process.env.SEED_ADMIN_EMAIL!;
    const hash = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD!, 12);
    const marker = "Синтетическая закупка для проверки Telegram";
    await db.$transaction(async (tx) => {
      const foreignUser = await tx.user.findFirst({ where: { email: { not: email } }, select: { id: true } });
      if (foreignUser) throw new Error("non-test user");
      const name = "ХЛЕБНО · тест Telegram";
      const entity = await tx.legalEntity.findFirst({ where: { name } }) ??
        await tx.legalEntity.create({ data: { name, status: "ACTIVE" } });
      const pointName = "Учебная точка А";
      const point = await tx.outlet.findFirst({ where: { legalEntityId: entity.id, name: pointName } }) ??
        await tx.outlet.create({ data: { name: pointName, city: "Тест", legalEntityId: entity.id, status: "ACTIVE" } });
      const warehouse = await tx.warehouse.findFirst({ where: { outletId: point.id, name: "Учебный склад" } }) ??
        await tx.warehouse.create({ data: { name: "Учебный склад", legalEntityId: entity.id, outletId: point.id } });
      const vendor = await tx.supplier.findFirst({ where: { name: "Учебный поставщик" } }) ??
        await tx.supplier.create({ data: { name: "Учебный поставщик" } });
      const item = await tx.stockItem.findFirst({ where: { name: "Учебная мука" } }) ??
        await tx.stockItem.create({ data: { name: "Учебная мука", kind: "RAW", unit: "кг" } });
      const actor = await tx.user.upsert({ where: { email }, create: { email, name: "Собственник · тест Telegram", role: "OWNER", passwordHash: hash }, update: {} });
      const old = await tx.purchaseOrder.findFirst({ where: { comment: marker, legalEntityId: entity.id } });
      if (!old) await tx.purchaseOrder.create({ data: {
        legalEntityId: entity.id, warehouseId: warehouse.id, supplierId: vendor.id, date: new Date(),
        createdById: actor.id, comment: marker, lines: { create: { itemId: item.id, qtyMilli: 3000, priceKop: 10_000 } },
      } });
    });
    console.log("HLEBNO_TELEGRAM_STAGE_DB_READY");
  } catch {
    console.error("HLEBNO_TELEGRAM_STAGE_DB_FAILED: " + step);
    process.exitCode = 1;
  } finally { await db?.$disconnect().catch(() => undefined); }
}
void run();
