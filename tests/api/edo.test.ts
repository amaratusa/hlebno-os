import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ownerClient, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { buildUpdXml, type UpdBuildLine } from "@/lib/edo/upd";
import { computeBalances } from "@/server/services/ops/stock";

let owner: Client;
const tag = () => Math.random().toString(36).slice(2, 8);
const inn = () => String(Math.floor(1_000_000_000 + Math.random() * 8_999_999_999));

/** Свежее юрлицо с двумя точками, поставщиком, позициями склада и подтверждённой заявкой — чтобы тесты не зависели друг от друга. */
async function world() {
  const t = tag();
  const buyerInn = inn();
  const entity = await db.legalEntity.create({ data: { name: `ООО Тест ${t}`, inn: buyerInn, kpp: "780101001", status: "ACTIVE" } });
  const outletA = await db.outlet.create({ data: { legalEntityId: entity.id, name: `Точка А ${t}`, city: "СПб", status: "OPEN" } });
  const outletB = await db.outlet.create({ data: { legalEntityId: entity.id, name: `Точка Б ${t}`, city: "СПб", status: "OPEN" } });
  const whA = await db.warehouse.create({ data: { legalEntityId: entity.id, outletId: outletA.id, name: `Склад А ${t}` } });
  const whB = await db.warehouse.create({ data: { legalEntityId: entity.id, outletId: outletB.id, name: `Склад Б ${t}` } });
  const sellerInn = inn();
  const supplier = await db.supplier.create({ data: { name: `Мельница ${t}`, inn: sellerInn, kpp: "780101001", status: "ACTIVE" } });
  const flour = await db.stockItem.create({ data: { name: `Мука пшеничная ${t}`, unit: "кг", kind: "RAW", costKop: BigInt(5000) } });
  const butter = await db.stockItem.create({ data: { name: `Масло сливочное ${t}`, unit: "кг", kind: "RAW", costKop: BigInt(60000) } });
  const po = await db.purchaseOrder.create({
    data: {
      legalEntityId: entity.id, supplierId: supplier.id, warehouseId: whA.id, status: "APPROVED", date: new Date("2026-12-01"),
      lines: { create: [{ itemId: flour.id, qtyMilli: 100_000, priceKop: BigInt(5000) }, { itemId: butter.id, qtyMilli: 20_000, priceKop: BigInt(60000) }] },
    },
    include: { lines: true },
  });
  return { t, entity, buyerInn, outletA, outletB, whA, whB, supplier, sellerInn, flour, butter, po };
}
type W = Awaited<ReturnType<typeof world>>;

async function mailbox(w: W, lines: UpdBuildLine[], opts: { number?: string; sellerInn?: string; sellerName?: string; totalOverride?: number } = {}) {
  const number = opts.number ?? `T-${tag()}`;
  const externalId = `emu-test-${randomUUID()}`;
  const xml = buildUpdXml({
    number, date: "2026-12-03", totalOverride: opts.totalOverride,
    seller: { name: opts.sellerName ?? w.supplier.name, inn: opts.sellerInn ?? w.sellerInn, kpp: "780101001" },
    buyer: { name: w.entity.name, inn: w.buyerInn, kpp: "780101001" }, lines,
  });
  await db.edoEmulatorDoc.create({ data: { externalId, xml } });
  return { externalId, number };
}
async function importDoc(w: W, ...args: Parameters<typeof mailbox> extends [W, ...infer R] ? R : never) {
  const m = await mailbox(w, ...args);
  const r = await owner.call("POST", "/edo/sync");
  expect(r.status).toBe(200);
  const doc = await db.edoDocument.findFirstOrThrow({ where: { operator: "EMULATOR", externalId: m.externalId } });
  return { ...m, id: doc.id, sync: r.data };
}
const flourLine = (w: W, over: Partial<UpdBuildLine> = {}): UpdBuildLine => ({ name: w.flour.name, unit: "кг", qty: 100, price: 50, vatRate: "без НДС", ...over });
const butterLine = (w: W, over: Partial<UpdBuildLine> = {}): UpdBuildLine => ({ name: w.butter.name, unit: "кг", qty: 20, price: 600, vatRate: "без НДС", ...over });

beforeAll(async () => { owner = await ownerClient(); });

describe("ЭДО: получение и разбор", () => {
  it("синхронизация забирает УПД из эмулятора, определяет поставщика, заявку, точку и сопоставляет позиции; повтор ничего не дублирует", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w), butterLine(w)]);
    expect(d.sync.operator).toBe("EMULATOR");
    expect(d.sync.emulated).toBe(true);
    expect(d.sync.imported).toBeGreaterThanOrEqual(1);
    const got = await owner.call("GET", `/edo/documents/${d.id}`);
    expect(got.status).toBe(200);
    expect(got.data.emulated).toBe(true);
    expect(got.data.doc.supplierId).toBe(w.supplier.id);
    expect(got.data.doc.purchaseOrderId).toBe(w.po.id);
    expect(got.data.doc.outletId).toBe(w.outletA.id);
    expect(got.data.doc.legalEntityId).toBe(w.entity.id);
    expect(got.data.doc.status).toBe("NEW");
    expect(got.data.doc.lines.map((l: { stockItemId: string }) => l.stockItemId)).toEqual([w.flour.id, w.butter.id]);
    expect(got.data.doc.totalKop).toBe(100 * 5000 + 20 * 60000);
    expect(got.data.discrepancies).toEqual([]);
    const again = await owner.call("POST", "/edo/sync");
    expect(again.data.imported).toBe(0);
    expect(await db.edoDocument.count({ where: { externalId: d.externalId } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "edo.synced" } })).toBeGreaterThan(0);
  });

  it("неизвестный поставщик не ломает импорт; нераспознанный покупатель даёт понятную ошибку", async () => {
    const w = await world();
    const d = await importDoc(w, [{ name: "Соль", unit: "кг", qty: 5, price: 20, vatRate: "без НДС" }], { sellerInn: inn(), sellerName: "ООО Неизвестный" });
    const got = await owner.call("GET", `/edo/documents/${d.id}`);
    expect(got.data.doc.supplierId).toBeNull();
    expect(got.data.doc.warnings.join(" ")).toContain("не найден в справочнике");
    expect(got.data.discrepancies.some((x: { kind: string }) => x.kind === "unmapped")).toBe(true);
    const xml = buildUpdXml({ number: "X", date: "2026-12-03", seller: { name: "S", inn: inn(), kpp: null }, buyer: { name: "Чужой", inn: inn(), kpp: null }, lines: [{ name: "a", unit: "шт", qty: 1, price: 1, vatRate: "без НДС" }] });
    const ext = `emu-test-${randomUUID()}`;
    await db.edoEmulatorDoc.create({ data: { externalId: ext, xml } });
    const r = await owner.call("POST", "/edo/sync");
    expect(r.data.errors.some((e: { externalId: string }) => e.externalId === ext)).toBe(true);
    await db.edoEmulatorDoc.delete({ where: { externalId: ext } });
  });

  it("ручная загрузка XML-файла: разбирается, повтор — 409, мусор — 400", async () => {
    const w = await world();
    const xml = buildUpdXml({ number: `F-${tag()}`, date: "2026-12-03", seller: { name: w.supplier.name, inn: w.sellerInn, kpp: null }, buyer: { name: w.entity.name, inn: w.buyerInn, kpp: null }, lines: [flourLine(w)] });
    const fd = () => { const f = new FormData(); f.set("file", new File([xml], "upd.xml", { type: "text/xml" })); return f; };
    const ok = await owner.call("POST", "/edo/documents/upload", fd());
    expect(ok.status).toBe(201);
    expect(ok.data.doc.operator).toBe("FILE");
    expect(ok.data.doc.emulated).toBe(false);
    expect(ok.data.manualDecision).toBe(true);
    expect((await owner.call("POST", "/edo/documents/upload", fd())).status).toBe(409);
    const bad = new FormData();
    bad.set("file", new File(["<a/>"], "x.xml"));
    expect((await owner.call("POST", "/edo/documents/upload", bad)).status).toBe(400);
    const dl = await owner.call("GET", `/edo/documents/${ok.data.doc.id}/xml`);
    expect(dl.status).toBe(200);
    expect(dl.res.headers.get("content-type")).toContain("xml");
  });
  it("один УПД из ЭДО и ручной загрузки сохраняется один раз", async () => {
    const w = await world();
    const number = `MULTI-${tag()}`;
    const upload = (fileId: string) => {
      const xml = buildUpdXml({ number, fileId, date: "2026-12-03", seller: { name: w.supplier.name, inn: w.sellerInn, kpp: null }, buyer: { name: w.entity.name, inn: w.buyerInn, kpp: null }, lines: [flourLine(w), butterLine(w)] });
      const f = new FormData();
      f.set("file", new File([xml], "document.xml", { type: "application/xml" }));
      return owner.call("POST", "/edo/documents/upload", f);
    };
    const manual = await upload("MANUAL-1");
    expect(manual.status).toBe(201);
    const incoming = await mailbox(w, [flourLine(w), butterLine(w)], { number });
    expect((await owner.call("POST", "/edo/sync")).status).toBe(200);
    expect(await db.edoDocument.count({ where: { legalEntityId: w.entity.id, number } })).toBe(1);
    expect(await db.edoDocument.count({ where: { externalId: incoming.externalId } })).toBe(0);
    expect((await upload("MANUAL-SECOND-COPY")).status).toBe(409);
  });

});

describe("ЭДО: сопоставление и приёмка", () => {
  it("сопоставление запоминается по ИНН и применяется к следующему документу; строку можно создать позицией склада", async () => {
    const w = await world();
    const d1 = await importDoc(w, [{ name: "Мука в/с 25кг мешок", code: "МК-25", unit: "кг", qty: 50, price: 48, vatRate: "без НДС" }]);
    const v1 = await owner.call("GET", `/edo/documents/${d1.id}`);
    const line = v1.data.doc.lines[0];
    expect(line.stockItemId).toBeNull();
    expect(v1.data.discrepancies.some((x: { blocking: boolean }) => x.blocking)).toBe(true);
    expect((await owner.call("POST", `/edo/documents/${d1.id}/receipt`, { warehouseId: w.whA.id })).status).toBe(400);
    const mapped = await owner.call("POST", `/edo/documents/${d1.id}/lines/${line.id}/map`, { stockItemId: w.flour.id });
    expect(mapped.status).toBe(200);
    expect(mapped.data.doc.lines[0].stockItemId).toBe(w.flour.id);
    expect(await db.edoItemMapping.count({ where: { sellerInn: w.sellerInn } })).toBe(2);

    const d2 = await importDoc(w, [{ name: "Мука в/с 25кг мешок", code: "МК-25", unit: "кг", qty: 25, price: 48, vatRate: "без НДС" }]);
    const v2 = await owner.call("GET", `/edo/documents/${d2.id}`);
    expect(v2.data.doc.lines[0].stockItemId).toBe(w.flour.id);

    const d3 = await importDoc(w, [{ name: "Дрожжи сухие", unit: "кг", qty: 2, price: 300, vatRate: "без НДС" }]);
    const l3 = (await owner.call("GET", `/edo/documents/${d3.id}`)).data.doc.lines[0];
    const created = await owner.call("POST", `/edo/documents/${d3.id}/lines/${l3.id}/map`, { create: true });
    expect(created.status).toBe(200);
    expect(created.data.doc.lines[0].stockItem.name).toBe("Дрожжи сухие");
    expect((await owner.call("POST", `/edo/documents/${d3.id}/lines/${l3.id}/map`, {})).status).toBe(400);
  });

  it("приёмка без расхождений: приход на склад, заявка принята, себестоимость обновлена, повтор — 409", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w), butterLine(w)]);
    const r = await owner.call("POST", `/edo/documents/${d.id}/receipt`, {});
    expect(r.status).toBe(200);
    expect(r.data.doc.receivedAt).toBeTruthy();
    const bal = await computeBalances([w.entity.id], w.whA.id);
    expect(bal.find((b) => b.itemId === w.flour.id)?.qtyMilli).toBe(100_000);
    expect(bal.find((b) => b.itemId === w.butter.id)?.qtyMilli).toBe(20_000);
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: w.po.id }, include: { lines: true } });
    expect(po.status).toBe("RECEIVED");
    expect(po.lines.every((l) => l.receivedMilli === l.qtyMilli)).toBe(true);
    expect((await owner.call("POST", `/edo/documents/${d.id}/receipt`, {})).status).toBe(409);
    expect(await db.stockMovement.count({ where: { purchaseOrderId: w.po.id, type: "RECEIPT" } })).toBe(2);
  });

  it("расхождения (меньше количество, дороже, лишняя позиция): без подтверждения нельзя, с подтверждением — по факту УПД", async () => {
    const w = await world();
    const extra = await db.stockItem.create({ data: { name: `Подарочная позиция ${w.t}`, unit: "шт", kind: "OTHER", costKop: BigInt(100) } });
    const d = await importDoc(w, [flourLine(w, { qty: 90 }), butterLine(w, { price: 648 }), { name: extra.name, unit: "шт", qty: 2, price: 150, vatRate: "без НДС" }]);
    const v = await owner.call("GET", `/edo/documents/${d.id}`);
    const kinds = v.data.discrepancies.map((x: { kind: string }) => x.kind);
    expect(kinds).toEqual(expect.arrayContaining(["qty", "price", "extra", "total"]));
    expect(v.data.can.receive).toBe(true);
    const no = await owner.call("POST", `/edo/documents/${d.id}/receipt`, {});
    expect(no.status).toBe(400);
    expect(no.data.error.message).toContain("расхождения");
    expect(await db.stockMovement.count({ where: { purchaseOrderId: w.po.id } })).toBe(0);
    const yes = await owner.call("POST", `/edo/documents/${d.id}/receipt`, { acceptDiscrepancy: true });
    expect(yes.status).toBe(200);
    const bal = await computeBalances([w.entity.id], w.whA.id);
    expect(bal.find((b) => b.itemId === w.flour.id)?.qtyMilli).toBe(90_000);
    expect(bal.find((b) => b.itemId === extra.id)?.qtyMilli).toBe(2_000);
    const butter = await db.stockItem.findUniqueOrThrow({ where: { id: w.butter.id } });
    expect(Number(butter.costKop)).toBe(64800);
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "edo.received", entityId: d.id } });
    expect(audit.summary).toContain("расхождений принято");
  });

  it("частичный УПД оставляет заявку открытой, следующий закрывает только оставшееся", async () => {
    const w = await world();
    const first = await importDoc(w, [flourLine(w, { qty: 40 })]);
    expect((await owner.call("POST", `/edo/documents/${first.id}/receipt`, { acceptDiscrepancy: true })).status).toBe(200);
    const open = await db.purchaseOrder.findUniqueOrThrow({ where: { id: w.po.id }, include: { lines: true } });
    expect(open).toMatchObject({ status: "APPROVED", receivedAt: null });
    expect(open.lines.find((l) => l.itemId === w.flour.id)).toMatchObject({ qtyMilli: 100_000, receivedMilli: 40_000 });
    expect(open.lines.find((l) => l.itemId === w.butter.id)?.receivedMilli).toBe(0);
    const last = await importDoc(w, [flourLine(w, { qty: 60 }), butterLine(w)]);
    expect((await owner.call("POST", `/edo/documents/${last.id}/receipt`, {})).status).toBe(200);
    const complete = await db.purchaseOrder.findUniqueOrThrow({ where: { id: w.po.id }, include: { lines: true } });
    expect(complete.status).toBe("RECEIVED");
    expect(complete.lines.every((l) => l.qtyMilli === l.receivedMilli)).toBe(true);
    expect(await db.stockMovement.count({ where: { purchaseOrderId: w.po.id, type: "RECEIPT" } })).toBe(3);
  });

  it("существующая копия УПД не создаёт вторую складскую приёмку", async () => {
    const w = await world();
    const first = await importDoc(w, [flourLine(w, { qty: 40 })]);
    const legacy = await importDoc(w, [flourLine(w, { qty: 40 })]);
    await db.edoDocument.update({ where: { id: legacy.id }, data: { number: first.number } });
    expect((await owner.call("POST", `/edo/documents/${first.id}/receipt`, { acceptDiscrepancy: true })).status).toBe(200);
    const repeated = await owner.call("POST", `/edo/documents/${legacy.id}/receipt`, { acceptDiscrepancy: true });
    expect(repeated.status).toBe(409);
    expect(await db.stockMovement.count({ where: { purchaseOrderId: w.po.id, type: "RECEIPT" } })).toBe(1);
  });

  it("без заявки: создаётся принятая заявка на выбранный склад; единицы пересчитываются (г → кг)", async () => {
    const w = await world();
    await db.purchaseOrder.update({ where: { id: w.po.id }, data: { status: "CANCELLED" } });
    const d = await importDoc(w, [{ name: w.flour.name, unit: "г", qty: 5000, price: 0.05, vatRate: "без НДС" }]);
    const v = await owner.call("GET", `/edo/documents/${d.id}`);
    expect(v.data.doc.purchaseOrderId).toBeNull();
    expect((await owner.call("POST", `/edo/documents/${d.id}/receipt`, {})).status).toBe(400);
    const r = await owner.call("POST", `/edo/documents/${d.id}/receipt`, { warehouseId: w.whB.id });
    expect(r.status).toBe(200);
    const bal = await computeBalances([w.entity.id], w.whB.id);
    expect(bal.find((b) => b.itemId === w.flour.id)?.qtyMilli).toBe(5_000);
    const doc = await db.edoDocument.findUniqueOrThrow({ where: { id: d.id } });
    expect(doc.outletId).toBe(w.outletB.id);
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: doc.purchaseOrderId! }, include: { lines: true } });
    expect(po.status).toBe("RECEIVED");
    expect(Number(po.lines[0].priceKop)).toBe(5000);
    expect((await owner.call("POST", `/edo/documents/${d.id}/receipt`, { warehouseId: "nope" })).status).toBe(409);
  });

  it("учёт НДС в стоимости: по умолчанию цена с НДС, при отключении — без НДС", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w, { vatRate: "22%", price: 50 })]);
    await owner.call("PATCH", `/edo/documents/${d.id}`, { purchaseOrderId: null });
    const r = await owner.call("POST", `/edo/documents/${d.id}/receipt`, { warehouseId: w.whA.id, acceptDiscrepancy: true });
    expect(r.status).toBe(200);
    expect(Number((await db.stockItem.findUniqueOrThrow({ where: { id: w.flour.id } })).costKop)).toBe(6100);
    const off = await owner.call("PATCH", "/edo/settings", { vatInCost: false });
    expect(off.data.vatInCost).toBe(false);
    const w2 = await world();
    const d2 = await importDoc(w2, [flourLine(w2, { vatRate: "22%", price: 50 })]);
    expect((await owner.call("POST", `/edo/documents/${d2.id}/receipt`, { acceptDiscrepancy: true })).status).toBe(200);
    expect(Number((await db.stockItem.findUniqueOrThrow({ where: { id: w2.flour.id } })).costKop)).toBe(5000);
    await owner.call("PATCH", "/edo/settings", { vatInCost: true });
  });
});

describe("ЭДО: подписание, отклонение, уточнение", () => {
  it("подпись в эмуляторе требует подтверждения имитации и приёмки; статус фиксируется и в эмуляторе; повтор — 409; журнал помечает эмуляцию", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w), butterLine(w)]);
    expect((await owner.call("POST", `/edo/documents/${d.id}/sign`, {})).status).toBe(400);
    const noReceipt = await owner.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true });
    expect(noReceipt.status).toBe(400);
    expect(noReceipt.data.error.message).toContain("приёмку");
    await owner.call("POST", `/edo/documents/${d.id}/receipt`, {});
    const ok = await owner.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true });
    expect(ok.status).toBe(200);
    expect(ok.data.doc.status).toBe("ACCEPTED");
    expect(ok.data.doc.emulated).toBe(true);
    expect((await db.edoEmulatorDoc.findUniqueOrThrow({ where: { externalId: d.externalId } })).status).toBe("ACCEPTED");
    expect((await owner.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true })).status).toBe(409);
    expect((await owner.call("POST", `/edo/documents/${d.id}/reject`, { reason: "Поздно уже" })).status).toBe(409);
    const a = await db.auditLog.findFirstOrThrow({ where: { action: "edo.signed", entityId: d.id } });
    expect(a.summary).toContain("ЭМУЛЯЦИЯ");
  });

  it("подпись без приёмки возможна только с явным подтверждением", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w)]);
    const r = await owner.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true, withoutReceipt: true });
    expect(r.status).toBe(200);
    expect(r.data.doc.receivedAt).toBeNull();
  });

  it("отклонение требует причину; отклонённый документ нельзя принять и подписать", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w)]);
    expect((await owner.call("POST", `/edo/documents/${d.id}/reject`, { reason: "нет" })).status).toBe(400);
    const r = await owner.call("POST", `/edo/documents/${d.id}/reject`, { reason: "Цена выше договорной" });
    expect(r.status).toBe(200);
    expect(r.data.doc.status).toBe("REJECTED");
    expect(r.data.doc.statusNote).toBe("Цена выше договорной");
    expect(r.data.can.receive).toBe(false);
    expect((await db.edoEmulatorDoc.findUniqueOrThrow({ where: { externalId: d.externalId } })).note).toBe("Цена выше договорной");
    expect((await owner.call("POST", `/edo/documents/${d.id}/receipt`, {})).status).toBe(409);
    expect((await owner.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true, withoutReceipt: true })).status).toBe(409);
  });

  it("запрос уточнения: статус «нужно уточнение», после исправления документ можно подписать", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w)]);
    const c = await owner.call("POST", `/edo/documents/${d.id}/clarify`, { reason: "Неверный номер договора" });
    expect(c.data.doc.status).toBe("NEEDS_CLARIFICATION");
    const ok = await owner.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true, withoutReceipt: true });
    expect(ok.data.doc.status).toBe("ACCEPTED");
  });

  it("документ из файла: решение — только отметка вручную, оператору ничего не уходит", async () => {
    const w = await world();
    const xml = buildUpdXml({ number: `F-${tag()}`, date: "2026-12-03", seller: { name: w.supplier.name, inn: w.sellerInn, kpp: null }, buyer: { name: w.entity.name, inn: w.buyerInn, kpp: null }, lines: [flourLine(w)] });
    const f = new FormData();
    f.set("file", new File([xml], "u.xml"));
    const up = await owner.call("POST", "/edo/documents/upload", f);
    const r = await owner.call("POST", `/edo/documents/${up.data.doc.id}/sign`, { withoutReceipt: true });
    expect(r.status).toBe(200);
    expect(r.data.doc.emulated).toBe(false);
    expect(r.data.doc.statusNote).toContain("вне ХЛЕБНО OS");
  });
});

describe("ЭДО: права и область доступа", () => {
  it("роли: бухгалтер только смотрит, продавец и курьер — нет доступа", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w)]);
    const acc = await userClient("ACCOUNTANT", { entities: [w.entity.id] });
    expect((await acc.c.call("GET", "/edo/documents")).status).toBe(200);
    expect((await acc.c.call("GET", `/edo/documents/${d.id}`)).status).toBe(200);
    expect((await acc.c.call("POST", `/edo/documents/${d.id}/receipt`, {})).status).toBe(403);
    expect((await acc.c.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true })).status).toBe(403);
    expect((await acc.c.call("POST", `/edo/documents/${d.id}/reject`, { reason: "Причина есть" })).status).toBe(403);
    expect((await acc.c.call("POST", "/edo/sync")).status).toBe(403);
    expect((await acc.c.call("GET", "/edo/settings")).status).toBe(403);
    for (const role of ["SELLER", "COURIER", "BAKER", "STOREKEEPER"] as const) {
      const u = await userClient(role, { entities: [w.entity.id] });
      expect((await u.c.call("GET", "/edo/documents")).status).toBe(403);
      expect((await u.c.call("GET", `/edo/documents/${d.id}`)).status).toBe(403);
    }
  });

  it("чужое юрлицо: список пуст, документ недоступен", async () => {
    const w = await world();
    const d = await importDoc(w, [flourLine(w)]);
    const other = await world();
    const fm = await userClient("FINANCE_MANAGER", { entities: [other.entity.id] });
    const list = await fm.c.call("GET", "/edo/documents");
    expect(list.data.some((x: { id: string }) => x.id === d.id)).toBe(false);
    expect((await fm.c.call("GET", `/edo/documents/${d.id}`)).status).toBe(403);
    expect((await fm.c.call("POST", `/edo/documents/${d.id}/sign`, { confirmEmulation: true, withoutReceipt: true })).status).toBe(403);
  });

  it("управляющий видит и обрабатывает только документы своей точки (по карточке сотрудника)", async () => {
    const w = await world();
    const a = await importDoc(w, [flourLine(w)]); // заявка на склад точки А → документ точки А
    const b = await importDoc(w, [flourLine(w)]);
    await owner.call("PATCH", `/edo/documents/${b.id}`, { purchaseOrderId: null, outletId: w.outletB.id });
    const mgrA = await userClient("OUTLET_MANAGER", { entities: [w.entity.id] });
    await db.employee.create({ data: { legalEntityId: w.entity.id, outletId: w.outletA.id, userId: mgrA.user.id, fullName: "Управляющий А", position: "Управляющий" } });
    const list = await mgrA.c.call("GET", "/edo/documents");
    expect(list.status).toBe(200);
    expect(list.data.map((x: { id: string }) => x.id)).toContain(a.id);
    expect(list.data.map((x: { id: string }) => x.id)).not.toContain(b.id);
    expect((await mgrA.c.call("GET", `/edo/documents/${b.id}`)).status).toBe(403);
    expect((await mgrA.c.call("POST", `/edo/documents/${b.id}/reject`, { reason: "Чужой документ" })).status).toBe(403);
    expect((await mgrA.c.call("PATCH", `/edo/documents/${a.id}`, { outletId: w.outletB.id })).status).toBe(403);
    const rec = await mgrA.c.call("POST", `/edo/documents/${a.id}/receipt`, { acceptDiscrepancy: true });
    expect(rec.status).toBe(200);
    const s = await mgrA.c.call("POST", `/edo/documents/${a.id}/sign`, { confirmEmulation: true });
    expect(s.status).toBe(200);
    // Для УПД без связанной заявки нельзя подставить склад чужой точки.
    const c = await importDoc(w, [flourLine(w)]);
    await owner.call("PATCH", `/edo/documents/${c.id}`, { outletId: w.outletA.id, purchaseOrderId: null });
    expect((await mgrA.c.call("POST", `/edo/documents/${c.id}/receipt`, { warehouseId: w.whB.id })).status).toBe(403);
    // Управляющий без назначенной точки ничего не видит.
    const lost = await userClient("OUTLET_MANAGER", { entities: [w.entity.id] });
    expect((await lost.c.call("GET", "/edo/documents")).status).toBe(403);
  });
  it("при ручной загрузке управляющий привязывает только заявку своей точки и не получает чужие варианты", async () => {
    const w = await world();
    const local = await userClient("OUTLET_MANAGER", { entities: [w.entity.id] });
    await db.employee.create({ data: { legalEntityId: w.entity.id, outletId: w.outletA.id, userId: local.user.id, fullName: "Управляющий А", position: "Управляющий" } });
    const foreign = await userClient("OUTLET_MANAGER", { entities: [w.entity.id] });
    await db.employee.create({ data: { legalEntityId: w.entity.id, outletId: w.outletB.id, userId: foreign.user.id, fullName: "Управляющий Б", position: "Управляющий" } });
    const number = `L-${tag()}`;
    const xml = buildUpdXml({ number, date: "2026-12-03", seller: { name: w.supplier.name, inn: w.sellerInn, kpp: null }, buyer: { name: w.entity.name, inn: w.buyerInn, kpp: null }, lines: [flourLine(w)] });
    const form = () => { const f = new FormData(); f.set("file", new File([xml], "upd.xml", { type: "text/xml" })); return f; };
    const denied = await foreign.c.call("POST", "/edo/documents/upload", form());
    expect(denied.status).toBe(403);
    expect(await db.edoDocument.count({ where: { number, legalEntityId: w.entity.id } })).toBe(0);
    const foreignOrder = await db.purchaseOrder.create({
      data: { legalEntityId: w.entity.id, supplierId: w.supplier.id, warehouseId: w.whB.id, status: "APPROVED", date: new Date("2026-12-01"),
        lines: { create: { itemId: w.flour.id, qtyMilli: 10_000, priceKop: BigInt(5000) } } },
    });
    const accepted = await local.c.call("POST", "/edo/documents/upload", form());
    expect(accepted.status).toBe(201);
    expect(accepted.data.doc).toMatchObject({ outletId: w.outletA.id, purchaseOrderId: w.po.id });
    expect(accepted.data.candidates.some((candidate: { id: string }) => candidate.id === foreignOrder.id)).toBe(false);
    expect(accepted.data.warehouses.map((wh: { id: string }) => wh.id)).toEqual([w.whA.id]);
    expect((await local.c.call("POST", "/edo/sync")).status).toBe(403);
  });

});

describe("ЭДО: настройки и эмулятор", () => {
  it("оператор: эмулятор по умолчанию, Диадок и СБИС выбрать нельзя; настройки у владельца и гендиректора, не у администратора", async () => {
    const s = await owner.call("GET", "/edo/settings");
    expect(s.status).toBe(200);
    expect(s.data.operator).toBe("EMULATOR");
    expect(s.data.adapters.find((a: { id: string }) => a.id === "DIADOC")).toMatchObject({ selectable: false, emulated: false });
    expect(s.data.adapters.find((a: { id: string }) => a.id === "DIADOC").status.state).toBe("NOT_IMPLEMENTED");
    expect(s.data.adapters.find((a: { id: string }) => a.id === "EMULATOR").emulated).toBe(true);
    expect((await owner.call("PATCH", "/edo/settings", { operator: "DIADOC" })).status).toBe(400);
    expect((await owner.call("PATCH", "/edo/settings", { operator: "SABY" })).status).toBe(400);
    const fm = await userClient("FINANCE_MANAGER", { entities: [] });
    expect((await fm.c.call("PATCH", "/edo/settings", { vatInCost: false })).status).toBe(403);
    const admin = await userClient("ADMIN");
    expect((await admin.c.call("GET", "/edo/settings")).status).toBe(403);
    const ceo = await userClient("CEO");
    expect((await ceo.c.call("GET", "/edo/settings")).status).toBe(200);
    expect((await owner.call("GET", "/edo/overview")).data.emulated).toBe(true);
  });

  it("«Имитировать входящий УПД» создаёт документ по заявке (в том числе с расхождениями) и он проходит весь путь", async () => {
    const w = await world();
    const r = await owner.call("POST", "/edo/emulator/incoming", { orderId: w.po.id, discrepancy: true });
    expect(r.status).toBe(201);
    expect((await owner.call("POST", "/edo/sync")).status).toBe(200);
    const doc = await db.edoDocument.findFirstOrThrow({ where: { externalId: r.data.externalId } });
    const v = await owner.call("GET", `/edo/documents/${doc.id}`);
    expect(v.data.doc.purchaseOrderId).toBe(w.po.id);
    expect(v.data.discrepancies.map((x: { kind: string }) => x.kind)).toEqual(expect.arrayContaining(["qty", "price", "unmapped"]));
    const nobody = await userClient("ACCOUNTANT", { entities: [w.entity.id] });
    expect((await nobody.c.call("POST", "/edo/emulator/incoming", {})).status).toBe(403);
  });

  it("обмен у оператора, который не реализован, даёт честную ошибку, а не пустой успех", async () => {
    await db.appSetting.upsert({ where: { key: "edo.operator" }, create: { key: "edo.operator", value: "DIADOC" }, update: { value: "DIADOC" } });
    try {
      const r = await owner.call("POST", "/edo/sync");
      expect(r.status).toBe(400);
      expect(r.data.error.message).toContain("не реализован");
    } finally {
      await db.appSetting.delete({ where: { key: "edo.operator" } });
    }
  });
});
