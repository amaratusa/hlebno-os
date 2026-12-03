/**
 * Демо-данные для раздела «ЭДО»: ИНН у демо-юрлица и поставщиков, две открытые заявки и три учебных УПД
 * в почтовом ящике ЭМУЛЯТОРА (один сходится с заявкой, один с расхождениями, один с неизвестной позицией).
 * Все ИНН, номера и суммы вымышленные. Документы появятся в разделе после нажатия «Получить».
 *
 *   DEMO_DATA=1 npx tsx prisma/demo-edo.ts
 *
 * Запускайте ТОЛЬКО на демо-базе. Повторный запуск ничего не дублирует.
 */
import "dotenv/config";
import { db } from "../src/server/db";
import { buildUpdXml, type UpdBuildLine } from "../src/lib/edo/upd";
import { todayMsk } from "../src/lib/dates";

const DEMO_PREFIX = "emu-demo-";

async function main() {
  if (process.env.DEMO_DATA !== "1") throw new Error("Только для демо-базы: запустите с DEMO_DATA=1");
  if (await db.edoEmulatorDoc.findFirst({ where: { externalId: { startsWith: DEMO_PREFIX } } })) return console.log("Демо-УПД уже есть.");

  const entity = await db.legalEntity.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const buyer = await db.legalEntity.update({ where: { id: entity.id }, data: { inn: entity.inn ?? "7800000011", kpp: entity.kpp ?? "780001001" } });
  const wh = await db.warehouse.findFirstOrThrow({ where: { legalEntityId: entity.id, isArchived: false }, orderBy: { createdAt: "asc" } });
  const sup = async (like: string, inn: string) => {
    const s = await db.supplier.findFirstOrThrow({ where: { name: { contains: like } } });
    return db.supplier.update({ where: { id: s.id }, data: { inn: s.inn ?? inn, kpp: s.kpp ?? "780101001" } });
  };
  const mill = await sup("Мельница", "7800000029");
  const dairy = await sup("Ферма", "7800000037");
  const pack = await sup("Упаковка", "7800000045");
  const item = (name: string) => db.stockItem.findFirstOrThrow({ where: { name } });
  const [flour, rye, butter, cream] = await Promise.all([item("Мука пшеничная в/с"), item("Мука ржаная обдирная"), item("Масло сливочное 82%"), item("Сливки 33%")]);

  const today = new Date(`${todayMsk()}T00:00:00.000Z`);
  const mkPo = (supplierId: string, lines: { itemId: string; qty: number; price: number }[]) =>
    db.purchaseOrder.create({ data: { legalEntityId: entity.id, supplierId, warehouseId: wh.id, status: "APPROVED", date: today, comment: "Демо для ЭДО", lines: { create: lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qty * 1000, priceKop: BigInt(l.price * 100) })) } } });
  await mkPo(mill.id, [{ itemId: flour.id, qty: 300, price: 52 }, { itemId: rye.id, qty: 100, price: 48 }]);
  await mkPo(dairy.id, [{ itemId: butter.id, qty: 20, price: 890 }, { itemId: cream.id, qty: 10, price: 420 }]);

  const d = todayMsk();
  const b = { name: buyer.name, inn: buyer.inn!, kpp: buyer.kpp };
  const docs: { id: string; number: string; seller: { name: string; inn: string; kpp: string | null }; lines: UpdBuildLine[] }[] = [
    { id: "1", number: "М-4821", seller: { name: mill.name, inn: mill.inn!, kpp: mill.kpp }, lines: [
      { name: "Мука пшеничная в/с", unit: "кг", qty: 300, price: 52, vatRate: "без НДС" }, { name: "Мука ржаная обдирная", unit: "кг", qty: 100, price: 48, vatRate: "без НДС" }] },
    { id: "2", number: "Л-0377", seller: { name: dairy.name, inn: dairy.inn!, kpp: dairy.kpp }, lines: [
      { name: "Масло сливочное 82%", unit: "кг", qty: 18, price: 920, vatRate: "без НДС" }, { name: "Сливки 33% (пакет 1 л)", unit: "л", qty: 10, price: 420, vatRate: "без НДС" }] },
    { id: "3", number: "УС-112", seller: { name: pack.name, inn: pack.inn!, kpp: pack.kpp }, lines: [
      { name: "Пакет крафт 20×30", unit: "шт", qty: 500, price: 6.5, vatRate: "без НДС" }] },
  ];
  for (const x of docs) await db.edoEmulatorDoc.create({ data: { externalId: `${DEMO_PREFIX}${x.id}`, xml: buildUpdXml({ number: x.number, date: d, seller: x.seller, buyer: b, lines: x.lines }) } });
  console.log("Готово: 3 учебных УПД в эмуляторе, 2 открытые заявки.");
}

main().then(() => db.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
