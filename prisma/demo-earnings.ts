/**
 * Демо-данные «Мой заработок»: выдуманная история смен кассиров (Анна ~100 смен, Марина ~40, «Продавец (демо)» — 4 для холодного старта),
 * условия оплаты, правила мотивации и задачи с наградой. Только для демо-базы (DEMO_DATA=1). Повторный запуск ничего не дублирует.
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-earnings.ts            — записать в базу из DATABASE_URL
 *   DEMO_DATA=1 npx tsx prisma/demo-earnings.ts --sql out.sql — только SQL (для демо-базы через консоль Supabase)
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { aggregateReceipts, type ReceiptForStat, type ShiftData } from "../src/lib/calc/earnings";
import { addDays, todayMsk } from "../src/lib/dates";

/** Ассортимент демо-точки (как в демо-базе): название, категория, цена в копейках, весовой. */
const CATALOG: [string, string, number, boolean][] = [
  ["Печенье овсяное (весовое)", "Кондитерские изделия", 89000, true], ["Пряники медовые (весовые)", "Кондитерские изделия", 76000, true],
  ["Капучино 400 мл", "Напитки", 28000, false], ["Ржаной на закваске", "Ремесленный хлеб", 29000, false], ["Пшеничный багет", "Ремесленный хлеб", 16000, false],
  ["Чиабатта с оливками", "Ремесленный хлеб", 23000, false], ["Круассан классический", "Выпечка", 18000, false], ["Круассан миндальный", "Выпечка", 24000, false],
  ["Синнабон с корицей", "Выпечка", 21000, false], ["Пирог с капустой", "Пироги", 19000, false], ["Киш с лососем и шпинатом", "Киши", 39000, false],
  ["Сэндвич с ростбифом", "Сэндвичи", 42000, false], ["Эклер ванильный", "Кондитерские изделия", 17000, false], ["Капучино 300 мл", "Напитки", 22000, false],
  ["Морс клюквенный", "Напитки", 15000, false],
];
const byCat = (c: string) => CATALOG.filter((p) => p[1] === c);

type Win = "morning" | "day" | "evening";
interface Persona {
  email: string;
  shifts: number;
  spanDays: number;
  /** Множитель потока покупателей по окнам смены. */
  flow: Record<Win, number>;
  /** Вероятность допродать напиток / второй товар по окнам. */
  drink: Record<Win, number>;
  extra: Record<Win, number>;
  /** Склонность к выпечке утром (сильная сторона Анны). */
  pastryBias: number;
  /** Рост за последние ~6 недель (кассир прислушивается к коучу). */
  growth: number;
}

export const PERSONAS: Persona[] = [
  { email: "anna@demo.hlebno.local", shifts: 100, spanDays: 170, flow: { morning: 1.15, day: 1, evening: 0.9 }, drink: { morning: 0.42, day: 0.25, evening: 0.12 }, extra: { morning: 0.35, day: 0.2, evening: 0.1 }, pastryBias: 1.6, growth: 0.07 },
  { email: "marina@demo.hlebno.local", shifts: 40, spanDays: 150, flow: { morning: 0.95, day: 1, evening: 1.1 }, drink: { morning: 0.3, day: 0.3, evening: 0.38 }, extra: { morning: 0.2, day: 0.25, evening: 0.33 }, pastryBias: 1, growth: 0.02 },
  { email: "seller@hlebno.local", shifts: 4, spanDays: 9, flow: { morning: 0.85, day: 0.85, evening: 0.85 }, drink: { morning: 0.25, day: 0.2, evening: 0.2 }, extra: { morning: 0.15, day: 0.15, evening: 0.15 }, pastryBias: 1, growth: 0 },
];

/** Покупатели в час (будний день), с 8 до 21. */
const CURVE: Record<number, number> = { 8: 9, 9: 12, 10: 10, 11: 8, 12: 10, 13: 11, 14: 8, 15: 7, 16: 8, 17: 10, 18: 12, 19: 10, 20: 6 };
const WEEKDAY_FLOW = [0.92, 0.9, 0.95, 0.97, 1.08, 1.3, 1.2]; // пн … вс

function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed: number) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];
const win = (h: number): Win => (h < 11 ? "morning" : h < 16 ? "day" : "evening");

function mainCategory(r: () => number, w: Win, pastryBias: number) {
  const weights: [string, number][] = w === "morning"
    ? [["Выпечка", 40 * pastryBias], ["Ремесленный хлеб", 22], ["Кондитерские изделия", 10], ["Пироги", 8], ["Сэндвичи", 8], ["Киши", 4], ["Напитки", 8]]
    : w === "day"
      ? [["Сэндвичи", 18], ["Киши", 14], ["Пироги", 14], ["Ремесленный хлеб", 20], ["Выпечка", 16 * Math.sqrt(pastryBias)], ["Кондитерские изделия", 10], ["Напитки", 8]]
      : [["Ремесленный хлеб", 34], ["Кондитерские изделия", 16], ["Выпечка", 12], ["Пироги", 14], ["Сэндвичи", 8], ["Киши", 6], ["Напитки", 10]];
  const total = weights.reduce((a, x) => a + x[1], 0);
  let x = r() * total;
  for (const [c, v] of weights) { x -= v; if (x <= 0) return c; }
  return weights[0][0];
}

function line(r: () => number, p: [string, string, number, boolean], qty = 1) {
  const qtyMilli = p[3] ? Math.round((0.2 + r() * 0.35) * 1000) : qty * 1000;
  return { name: p[0], category: p[1], qtyMilli, amountKop: Math.round((p[2] * qtyMilli) / 1000) };
}

export function simulateShift(persona: Persona, date: string): { revenueKop: number; receipts: number; data: ShiftData } {
  const r = rng(hash(`${persona.email}|${date}`));
  const wd = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const daysAgo = Math.round((Date.parse(`${todayMsk()}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
  const season = 1 + 0.1 * Math.max(0, 1 - daysAgo / 170); // плавный рост к декабрю
  const dayMood = 0.86 + r() * 0.34; // погода, праздники, очередь — разброс по дням
  const receipts: ReceiptForStat[] = [];
  for (const [hs, base] of Object.entries(CURVE)) {
    const h = Number(hs), w = win(h);
    const trend = 1 + persona.growth * Math.max(0, 1 - daysAgo / 45);
      const n = Math.round(base * WEEKDAY_FLOW[wd] * season * trend * dayMood * persona.flow[w] * (0.85 + r() * 0.3));
    for (let i = 0; i < n; i++) {
      const lines = [];
      const cat = mainCategory(r, w, persona.pastryBias);
      const main = pick(r, byCat(cat));
      lines.push(line(r, main, cat === "Ремесленный хлеб" && r() < 0.2 ? 2 : 1));
      if (cat !== "Напитки" && r() < persona.drink[w]) lines.push(line(r, pick(r, byCat("Напитки"))));
      if (r() < persona.extra[w]) lines.push(line(r, pick(r, CATALOG.filter((p) => p[1] !== "Напитки" && !p[3]))));
      const soldAt = new Date(`${date}T${String(h).padStart(2, "0")}:${String(Math.floor(r() * 60)).padStart(2, "0")}:00+03:00`);
      receipts.push({ soldAt, totalKop: lines.reduce((a, l) => a + l.amountKop, 0), refund: false, lines });
    }
  }
  return aggregateReceipts(receipts);
}

/** Даты смен: равномерно по периоду до вчерашнего дня. */
export function shiftDates(persona: Persona): string[] {
  const r = rng(hash(`dates|${persona.email}`));
  const today = todayMsk();
  const out = new Set<string>();
  let guard = 0;
  while (out.size < persona.shifts && guard++ < 10_000) {
    const back = 1 + Math.floor(r() * persona.spanDays);
    out.add(addDays(today, -back));
  }
  return [...out].sort();
}

const PROFILES: Record<string, { payMode: "SHIFT" | "MONTHLY"; baseKop: number; plannedShifts: number | null; normBonusKop: number; tierBonusKop: number }> = {
  "anna@demo.hlebno.local": { payMode: "SHIFT", baseKop: 280_000, plannedShifts: 20, normBonusKop: 40_000, tierBonusKop: 20_000 },
  "marina@demo.hlebno.local": { payMode: "MONTHLY", baseKop: 6_500_000, plannedShifts: null, normBonusKop: 40_000, tierBonusKop: 20_000 },
  "seller@hlebno.local": { payMode: "SHIFT", baseKop: 250_000, plannedShifts: 14, normBonusKop: 30_000, tierBonusKop: 15_000 },
  "ilya@demo.hlebno.local": { payMode: "MONTHLY", baseKop: 6_000_000, plannedShifts: null, normBonusKop: 0, tierBonusKop: 0 },
  "olga@demo.hlebno.local": { payMode: "MONTHLY", baseKop: 7_000_000, plannedShifts: null, normBonusKop: 0, tierBonusKop: 0 },
};

const TASKS: { email: string; title: string; description: string; rewardKop: number | null; metricKey: string | null; done: boolean }[] = [
  { email: "anna@demo.hlebno.local", title: "Выкладка новой витрины к выходным (демо)", description: "Переставить витрину по новой схеме: хлеб слева, выпечка по центру.", rewardKop: 30_000, metricKey: null, done: true },
  { email: "seller@hlebno.local", title: "Выучить новинки декабря и рассказать трём покупателям (демо)", description: "Новые позиции к Новому году: пряники, штоллен.", rewardKop: 20_000, metricKey: null, done: false },
  { email: "olga@demo.hlebno.local", title: "Запустить техкарту «Штоллен» в продажу (демо)", description: "Техкарта, себестоимость, пробная партия.", rewardKop: null, metricKey: "technologist.new_recipe", done: true },
];

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

function sql(): string {
  const out: string[] = ["BEGIN;", "SET LOCAL ROLE hlebno_app;"];
  out.push(`INSERT INTO "EarningSettings" (id, "legalEntityId", "monthlyBudgetKop", "minBonusKop", "maxBonusKop", "normUpliftBp", "defaultNormKop", "goalsPerShift", "goalRewardKop", "updatedAt")
SELECT gen_random_uuid()::text, e.id, 3000000, 5000, 100000, 500, 3500000, 3, 15000, now() FROM "LegalEntity" e ON CONFLICT ("legalEntityId") DO NOTHING;`);
  for (const [email, p] of Object.entries(PROFILES)) {
    out.push(`INSERT INTO "EarningProfile" (id, "userId", "legalEntityId", "outletId", "payMode", "baseKop", "plannedShifts", "normEnabled", "normBonusKop", "tierBonusKop", "updatedAt")
SELECT gen_random_uuid()::text, u.id, (SELECT "legalEntityId" FROM "UserLegalEntity" WHERE "userId" = u.id LIMIT 1), (SELECT "outletId" FROM "Employee" WHERE "userId" = u.id LIMIT 1), '${p.payMode}', ${p.baseKop}, ${p.plannedShifts ?? "NULL"}, ${p.normBonusKop > 0}, ${p.normBonusKop}, ${p.tierBonusKop}, now()
FROM "User" u WHERE u.email = ${q(email)} ON CONFLICT ("userId") DO NOTHING;`);
  }
  for (const persona of PERSONAS) {
    const rows = shiftDates(persona).map((d) => { const s = simulateShift(persona, d); return `(${q(`demo:${persona.email}:${d}`)}, ${q(d)}, ${s.revenueKop}, ${s.receipts}, ${q(JSON.stringify(s.data))})`; });
    for (let i = 0; i < rows.length; i += 25) {
      out.push(`INSERT INTO "CashierShiftStat" (id, key, "legalEntityId", "outletId", "userId", date, "revenueKop", receipts, data, demo)
SELECT gen_random_uuid()::text, v.key, o."legalEntityId", o.id, u.id, v.d::date, v.rev, v.n, v.data::jsonb, true
FROM (VALUES ${rows.slice(i, i + 25).join(",\n")}) v(key, d, rev, n, data)
JOIN "User" u ON u.email = ${q(persona.email)}
CROSS JOIN LATERAL (SELECT ou.id, ou."legalEntityId" FROM "Outlet" ou ORDER BY (ou.id = (SELECT "outletId" FROM "Employee" WHERE "userId" = u.id LIMIT 1)) DESC NULLS LAST, ou."createdAt" LIMIT 1) o
ON CONFLICT (key) DO NOTHING;`);
    }
  }
  for (const t of TASKS) {
    out.push(`INSERT INTO "WorkTask" (id, title, description, status, priority, "dueDate", "assigneeId", "outletId", "completedAt", "rewardKop", "rewardStatus", "metricKey", "updatedAt")
SELECT gen_random_uuid()::text, ${q(t.title)}, ${q(t.description)}, '${t.done ? "DONE" : "TODO"}', 'NORMAL', (now() AT TIME ZONE 'Europe/Moscow')::date + ${t.done ? -1 : 3}, u.id, (SELECT "outletId" FROM "Employee" WHERE "userId" = u.id LIMIT 1), ${t.done ? "now() - interval '3 hours'" : "NULL"}, ${t.rewardKop ?? "NULL"}, ${t.done ? "'PENDING'" : "NULL"}, ${t.metricKey ? q(t.metricKey) : "NULL"}, now()
FROM "User" u WHERE u.email = ${q(t.email)} AND NOT EXISTS (SELECT 1 FROM "WorkTask" w WHERE w.title = ${q(t.title)});`);
  }
  out.push("COMMIT;");
  return out.join("\n");
}

async function toDb() {
  const { db } = await import("../src/server/db");
  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  await db.earningSettings.upsert({ where: { legalEntityId: entity.id }, create: { legalEntityId: entity.id }, update: {} });
  for (const [email, p] of Object.entries(PROFILES)) {
    const u = await db.user.findUnique({ where: { email }, include: { employee: true, memberships: true } });
    if (!u) continue;
    await db.earningProfile.upsert({ where: { userId: u.id }, update: {}, create: { userId: u.id, legalEntityId: u.memberships[0]?.legalEntityId ?? entity.id, outletId: u.employee?.outletId ?? null, payMode: p.payMode, baseKop: BigInt(p.baseKop), plannedShifts: p.plannedShifts, normEnabled: p.normBonusKop > 0, normBonusKop: BigInt(p.normBonusKop), tierBonusKop: BigInt(p.tierBonusKop) } });
  }
  for (const persona of PERSONAS) {
    const u = await db.user.findUnique({ where: { email: persona.email }, include: { employee: true } });
    if (!u) { console.log(`нет пользователя ${persona.email} — пропуск`); continue; }
    const outlet = (u.employee?.outletId && (await db.outlet.findUnique({ where: { id: u.employee.outletId } }))) || (await db.outlet.findFirstOrThrow({ orderBy: { createdAt: "asc" } }));
    const data = shiftDates(persona).map((d) => { const s = simulateShift(persona, d); return { key: `demo:${persona.email}:${d}`, legalEntityId: outlet.legalEntityId, outletId: outlet.id, userId: u.id, date: new Date(`${d}T00:00:00Z`), revenueKop: BigInt(s.revenueKop), receipts: s.receipts, data: s.data as never, demo: true }; });
    const r = await db.cashierShiftStat.createMany({ data, skipDuplicates: true });
    console.log(`${persona.email}: смен ${data.length}, добавлено ${r.count}`);
  }
  for (const t of TASKS) {
    const u = await db.user.findUnique({ where: { email: t.email }, include: { employee: true } });
    if (!u || (await db.workTask.findFirst({ where: { title: t.title } }))) continue;
    await db.workTask.create({ data: { title: t.title, description: t.description, status: t.done ? "DONE" : "TODO", assigneeId: u.id, outletId: u.employee?.outletId ?? null, completedAt: t.done ? new Date() : null, rewardKop: t.rewardKop == null ? null : BigInt(t.rewardKop), rewardStatus: t.done ? "PENDING" : null, metricKey: t.metricKey, dueDate: new Date(`${addDays(todayMsk(), t.done ? -1 : 3)}T00:00:00Z`) } });
  }
  await db.$disconnect();
}

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  const i = process.argv.indexOf("--sql");
  if (i > 0) {
    const file = process.argv[i + 1] ?? "demo-earnings.sql";
    writeFileSync(file, sql());
    console.log(`SQL записан в ${file}`);
    return;
  }
  await toDb();
}

if (process.argv[1]?.includes("demo-earnings")) main().catch((e) => { console.error(e); process.exit(1); });
