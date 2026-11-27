/**
 * Демо-переписка для мессенджера (только для показа и проверки интерфейса).
 * Создаёт несколько демо-сотрудников с адресами @demo.hlebno.local, привязывает их к первой точке,
 * ставит смены на сегодня и заполняет чаты. Повторный запуск ничего не дублирует.
 *
 *   npm run db:demo-messenger            — создать
 *   npm run db:demo-messenger -- --remove — удалить всё демо (пользователей, их чаты и сообщения)
 *
 * Войти под демо-сотрудниками нельзя: пароль случайный и нигде не сохраняется.
 */
import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import PDFDocument from "pdfkit";
import { db } from "../src/server/db";
import { syncAutoConversations } from "../src/server/services/messenger";
import { directKey, ANNOUNCEMENTS_KEY } from "../src/lib/messenger";
import { todayMsk } from "../src/lib/dates";
import type { Role } from "../src/generated/prisma/client";

const DOMAIN = "demo.hlebno.local";
const OWNER_DEMO = [
  "Коллеги, с понедельника открываемся в 7:30 — на полчаса раньше. График смен уже обновлён в системе.",
  "Марина, подготовь, пожалуйста, к четвергу отчёт по списаниям за ноябрь.",
  "Спасибо, посмотрю вечером 👍",
];
const PEOPLE: { key: string; name: string; role: Role; position: string }[] = [
  { key: "marina", name: "Марина Орлова", role: "OUTLET_MANAGER", position: "Управляющая точкой" },
  { key: "anna", name: "Анна Смирнова", role: "SELLER", position: "Продавец-кассир" },
  { key: "ilya", name: "Илья Котов", role: "BAKER", position: "Пекарь" },
  { key: "olga", name: "Ольга Белова", role: "TECHNOLOGIST", position: "Технолог" },
];

async function remove() {
  const users = await db.user.findMany({ where: { email: { endsWith: `@${DOMAIN}` } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  if (!ids.length) return console.log("Демо-данных нет.");
  await db.conversation.deleteMany({ where: { kind: "DIRECT", members: { some: { userId: { in: ids } } } } });
  await db.message.deleteMany({ where: { OR: [{ authorId: { in: ids } }, { body: { in: OWNER_DEMO } }] } });
  await db.employee.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await syncAutoConversations();
  console.log(`Удалено демо-сотрудников: ${ids.length}.`);
}

function pdf(): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: "A5", margin: 36 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.font(path.join(process.cwd(), "assets/fonts/DejaVuSans-Bold.ttf")).fontSize(14).text("Накладная (демо)");
    doc.font(path.join(process.cwd(), "assets/fonts/DejaVuSans.ttf")).fontSize(10).moveDown().text("Мука пшеничная т/с — 10 мешков по 50 кг\nМука ржаная обдирная — 4 мешка по 50 кг\nДрожжи прессованные — 5 кг");
    doc.end();
  });
}

async function main() {
  if (process.argv.includes("--remove")) return remove();
  const owner = await db.user.findFirst({ where: { role: "OWNER", isActive: true, email: { not: { endsWith: `@${DOMAIN}` } } }, orderBy: { createdAt: "asc" } });
  const entity = await db.legalEntity.findFirst({ orderBy: { createdAt: "asc" } });
  const outlet = await db.outlet.findFirst({ orderBy: { createdAt: "asc" } });
  if (!owner || !entity || !outlet) throw new Error("Сначала выполните основной сид (npm run db:seed)");
  if (await db.message.count({ where: { author: { email: { endsWith: `@${DOMAIN}` } } } })) return console.log("Демо-переписка уже есть.");

  const u: Record<string, string> = {};
  for (const p of PEOPLE) {
    const email = `${p.key}@${DOMAIN}`;
    const user = await db.user.upsert({
      where: { email },
      create: { email, name: p.name, role: p.role, passwordHash: await bcrypt.hash(randomBytes(24).toString("base64"), 10), mustChangePassword: true, memberships: { create: { legalEntityId: entity.id } } },
      update: {},
    });
    u[p.key] = user.id;
    const emp = await db.employee.upsert({
      where: { userId: user.id },
      create: { legalEntityId: entity.id, outletId: outlet.id, userId: user.id, fullName: p.name, position: p.position, notes: "Демо-сотрудник для мессенджера" },
      update: {},
    });
    if (p.key !== "olga") {
      await db.shift.create({ data: { employeeId: emp.id, outletId: outlet.id, date: new Date(`${todayMsk()}T00:00:00.000Z`), startTime: p.key === "ilya" ? "05:00" : "08:00", endTime: p.key === "ilya" ? "14:00" : "20:00" } });
    }
  }
  u.owner = owner.id;
  await syncAutoConversations();

  const now = Date.now();
  const at = (minAgo: number) => new Date(now - minAgo * 60_000);
  const conv = (autoKey: string) => db.conversation.findUniqueOrThrow({ where: { autoKey } });
  const post = async (conversationId: string, who: string, minAgo: number, body: string, extra: { replyToId?: string; pinned?: boolean } = {}) => {
    const m = await db.message.create({ data: { conversationId, authorId: u[who], body, createdAt: at(minAgo), replyToId: extra.replyToId, ...(extra.pinned ? { pinnedAt: at(minAgo), pinnedById: u.owner } : {}) } });
    await db.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: at(minAgo) } });
    return m;
  };
  const read = (conversationId: string, who: string, minAgo: number) =>
    db.conversationMember.updateMany({ where: { conversationId, userId: u[who] }, data: { lastReadAt: at(minAgo) } });
  const direct = async (a: string, b: string) => {
    const key = directKey(u[a], u[b]);
    return db.conversation.upsert({ where: { directKey: key }, create: { kind: "DIRECT", directKey: key, createdById: u[a], members: { create: [{ userId: u[a] }, { userId: u[b] }] } }, update: {} });
  };

  // Объявления
  const ann = await conv(ANNOUNCEMENTS_KEY);
  await post(ann.id, "owner", 26 * 60, "Коллеги, с понедельника открываемся в 7:30 — на полчаса раньше. График смен уже обновлён в системе.", { pinned: true });
  await post(ann.id, "marina", 95, "Напоминаю: до пятницы всем продлить медкнижки. Список у меня, подходите после смены.");
  for (const k of ["anna", "ilya", "olga"]) await read(ann.id, k, 90);

  // Чат точки
  const shop = await conv(`outlet:${outlet.id}`);
  await post(shop.id, "marina", 240, "Доброе утро! Сегодня ждём поставку муки к 11:00, Илья, примешь?");
  await post(shop.id, "ilya", 236, "Да, буду на месте. Проверю влажность и сроки.");
  const q = await post(shop.id, "anna", 52, "Закончились бумажные пакеты среднего размера, осталось штук 20.");
  await post(shop.id, "marina", 47, "Заказала, привезут завтра утром. Пока отдаём в крафтовых.", { replyToId: q.id });
  await post(shop.id, "anna", 12, "Ржаной на закваске разобрали, на витрине пусто. Будет ещё выпечка?");
  await read(shop.id, "owner", 40);
  for (const k of ["marina", "anna"]) await read(shop.id, k, 10);

  // Смена
  const shift = await db.conversation.findFirst({ where: { autoKey: { startsWith: `shift:${outlet.id}:` }, archivedAt: null } });
  if (shift) {
    await post(shift.id, "marina", 300, "Смена, привет! Сегодня дегустация новых круассанов с 12 до 14.");
    await post(shift.id, "ilya", 18, "Вторая партия ржаного в печи, будет через 40 минут.");
  }

  // Производство
  const prod = await db.conversation.findUnique({ where: { autoKey: "dept:production" } });
  if (prod) {
    await post(prod.id, "olga", 180, "Обновила техкарту бриоши: масла 22% вместо 20%. Проверьте перед замесом.", { pinned: true });
    await post(prod.id, "ilya", 170, "Принял, сегодня пеку по новой.");
    await read(prod.id, "owner", 160);
  }

  // Личные
  const dm1 = await direct("owner", "marina");
  const m1 = await post(dm1.id, "owner", 26 * 60 + 30, "Марина, подготовь, пожалуйста, к четвергу отчёт по списаниям за ноябрь.");
  await post(dm1.id, "marina", 25 * 60, "Хорошо, соберу из склада и пришлю сюда.", { replyToId: m1.id });
  const inv = await post(dm1.id, "marina", 35, "Пришла накладная от мельницы, прикладываю. Цена на ржаную муку выросла на 6%.");
  const file = await pdf();
  const storageKey = `messenger/${new Date().toISOString().slice(0, 7)}/${randomUUID()}`;
  const dest = path.join(path.resolve(process.env.UPLOAD_DIR ?? "./storage/uploads"), storageKey);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, file);
  await db.messageAttachment.create({ data: { messageId: inv.id, fileName: "Накладная_мельница_ноябрь.pdf", mimeType: "application/pdf", sizeBytes: file.length, storageKey, uploadedById: u.marina } });
  await post(dm1.id, "marina", 33, "Можем сегодня созвониться минут на 10?");
  await read(dm1.id, "marina", 30);
  await read(dm1.id, "owner", 25 * 60);

  const dm2 = await direct("owner", "olga");
  await post(dm2.id, "olga", 26 * 60 + 5, "Отправила вам расчёт себестоимости нового багета.");
  await post(dm2.id, "owner", 26 * 60, "Спасибо, посмотрю вечером 👍");
  await read(dm2.id, "olga", 26 * 60);
  await read(dm2.id, "owner", 26 * 60);

  console.log("Демо-переписка создана: объявления, чат точки, смены, производство, два личных чата.");
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
