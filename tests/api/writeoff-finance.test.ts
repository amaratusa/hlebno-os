import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { computeBalances } from "@/server/services/ops/stock";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;

const uid = () => randomUUID();

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
});

async function stock() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Спис-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const wh = await db.warehouse.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Склад ${tag}` } });
  const flour = await db.stockItem.create({ data: { name: `Мука ${tag}`, unit: "кг", kind: "RAW", costKop: BigInt(5_200) } });
  const bread = await db.stockItem.create({ data: { name: `Хлеб ${tag}`, unit: "шт", kind: "FINISHED", costKop: BigInt(9_000) } });
  await db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId: flour.id, type: "RECEIPT", qtyMilli: 10_000, unitCostKop: BigInt(5_200), date: new Date("2026-11-01") } });
  await db.stockMovement.create({ data: { legalEntityId: entityId, warehouseId: wh.id, itemId: bread.id, type: "PRODUCTION_IN", qtyMilli: 8_000, unitCostKop: BigInt(9_000), date: new Date("2026-11-01") } });
  return { outlet, wh, flour, bread };
}

describe("акты списания", () => {
  it("черновик → проведение списывает остаток и создаёт расход «Списания», повтор и недостаток блокируются, отмена возвращает остаток", async () => {
    const s = await stock();
    const created = await owner.call("POST", "/write-off-acts", {
      warehouseId: s.wh.id, date: "2026-11-20", reason: "SPOILAGE", comment: "Подмок хлеб",
      lines: [
        { itemId: s.bread.id, qtyMilli: 3_000, unitCostKop: 9_000 },
        { itemId: s.flour.id, qtyMilli: 1_000, unitCostKop: 5_200 },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.data.status).toBe("DRAFT");
    expect(created.data.totalCostKop).toBe(3 * 9_000 + 5_200);
    expect(created.data.number).toBeGreaterThan(0);

    const tooMuch = await owner.call("POST", "/write-off-acts", {
      warehouseId: s.wh.id, date: "2026-11-20", reason: "EXPIRED",
      lines: [{ itemId: s.bread.id, qtyMilli: 100_000, unitCostKop: 9_000 }],
    });
    expect(tooMuch.status).toBe(201);
    expect(tooMuch.data.warnings?.length).toBeGreaterThan(0);
    expect((await owner.call("POST", `/write-off-acts/${tooMuch.data.id}/post`)).status).toBe(400);

    const post = await owner.call("POST", `/write-off-acts/${created.data.id}/post`);
    expect(post.status).toBe(200);
    expect(post.data.status).toBe("POSTED");
    expect((await owner.call("POST", `/write-off-acts/${created.data.id}/post`)).status).toBe(409);

    const bal = await computeBalances([entityId], s.wh.id);
    expect(bal.find((b) => b.itemId === s.bread.id)?.qtyMilli).toBe(5_000);
    expect(bal.find((b) => b.itemId === s.flour.id)?.qtyMilli).toBe(9_000);

    const tx = await db.transaction.findFirst({ where: { source: "WRITE_OFF", sourceId: created.data.id } });
    expect(tx).toBeTruthy();
    expect(tx!.kind).toBe("EXPENSE");
    expect(tx!.nonCash).toBe(true);
    expect(Number(tx!.amountKop)).toBe(created.data.totalCostKop);
    const cat = await db.financeCategory.findUniqueOrThrow({ where: { id: tx!.categoryId! } });
    expect(cat.name).toBe("Списания");

    const cancel = await owner.call("POST", `/write-off-acts/${created.data.id}/cancel`, { reason: "Ошиблись" });
    expect(cancel.status).toBe(200);
    expect(cancel.data.status).toBe("CANCELLED");
    const bal2 = await computeBalances([entityId], s.wh.id);
    expect(bal2.find((b) => b.itemId === s.bread.id)?.qtyMilli).toBe(8_000);
    const tx2 = await db.transaction.findUniqueOrThrow({ where: { id: tx!.id } });
    expect(tx2.status).toBe("CANCELLED");
  });

  it("кладовщик и технолог создают, продавец — черновик своей точки, проводить может управляющий, продавец не видит чужой склад", async () => {
    const s = await stock();
    const other = await stock();
    const keeper = await userClient("STOREKEEPER", { entities: [entityId] });
    const tech = await userClient("TECHNOLOGIST", { entities: [entityId] });
    const seller = await userClient("SELLER", { entities: [entityId] });
    await db.employee.create({ data: { legalEntityId: entityId, outletId: s.outlet.id, userId: seller.user.id, fullName: "Продавец тест", position: "Продавец" } });
    const manager = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: s.outlet.id });

    const draft = await keeper.c.call("POST", "/write-off-acts", {
      warehouseId: s.wh.id, date: "2026-11-21", reason: "TASTING",
      lines: [{ itemId: s.bread.id, qtyMilli: 1_000, unitCostKop: 9_000 }],
    });
    expect(draft.status).toBe(201);
    expect((await keeper.c.call("POST", `/write-off-acts/${draft.data.id}/post`)).status).toBe(403);

    const tDraft = await tech.c.call("POST", "/write-off-acts", {
      warehouseId: s.wh.id, date: "2026-11-21", reason: "DEFECT",
      lines: [{ itemId: s.flour.id, qtyMilli: 500, unitCostKop: 5_200 }],
    });
    expect(tDraft.status).toBe(201);
    expect((await tech.c.call("POST", `/write-off-acts/${tDraft.data.id}/post`)).status).toBe(403);

    const sDraft = await seller.c.call("POST", "/write-off-acts", {
      warehouseId: s.wh.id, date: "2026-11-21", reason: "EXPIRED",
      lines: [{ itemId: s.bread.id, qtyMilli: 1_000, unitCostKop: 9_000 }],
    });
    expect(sDraft.status).toBe(201);
    const foreign = await seller.c.call("POST", "/write-off-acts", {
      warehouseId: other.wh.id, date: "2026-11-21", reason: "EXPIRED",
      lines: [{ itemId: other.bread.id, qtyMilli: 1_000, unitCostKop: 9_000 }],
    });
    expect(foreign.status).toBe(403);

    const posted = await manager.c.call("POST", `/write-off-acts/${draft.data.id}/post`);
    expect(posted.status).toBe(200);
    expect(posted.data.status).toBe("POSTED");
  });

  it("быстрое списание остатка витрины собирает готовую продукцию с остатком", async () => {
    const s = await stock();
    const r = await owner.call("POST", "/write-off-acts/from-showcase", { warehouseId: s.wh.id, reason: "EXPIRED" });
    expect(r.status).toBe(201);
    expect(r.data.status).toBe("DRAFT");
    expect(r.data.lines.some((l: { itemId: string; qtyMilli: number }) => l.itemId === s.bread.id && l.qtyMilli === 8_000)).toBe(true);
    expect(r.data.lines.some((l: { itemId: string }) => l.itemId === s.flour.id)).toBe(false);
  });
});

describe("выручка кассы в финансы", () => {
  it("при закрытии смены создаёт поступления по видам оплаты, идемпотентна, внесение — перевод, не доход", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `КассаФин-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const cashAcc = await db.account.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Касса ${tag}`, type: "CASH", openingBalanceKop: BigInt(0), openingDate: new Date("2026-01-01") } });
    const bankAcc = await db.account.create({ data: { legalEntityId: entityId, name: `Банк ${tag}`, type: "BANK", openingBalanceKop: BigInt(0), openingDate: new Date("2026-01-01") } });
    const safeAcc = await db.account.create({ data: { legalEntityId: entityId, name: `Сейф ${tag}`, type: "CASH", openingBalanceKop: BigInt(50_000_00), openingDate: new Date("2026-01-01") } });
    const cat = await db.productCategory.create({ data: { name: `Фин ${tag}` } });
    const bread = await db.product.create({ data: { name: `Булка ${tag}`, priceKop: BigInt(20_000), categoryId: cat.id, outletIds: [outlet.id] } });

    const settings = await owner.call("PATCH", "/finance/pos-revenue", {
      outletId: outlet.id, mode: "SHIFT", cashAccountId: cashAcc.id, cardAccountId: bankAcc.id, safeAccountId: safeAcc.id, enabled: true,
    });
    expect(settings.status).toBe(200);

    const opened = await owner.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 10_000 });
    expect(opened.status).toBe(201);
    const shiftId = opened.data.shift.id as string;

    const cashSale = await owner.call("POST", "/pos/receipts", {
      clientId: uid(), outletId: outlet.id, tenderedKop: 40_000,
      lines: [{ productId: bread.id, qtyMilli: 2000, priceKop: 20_000 }],
    });
    expect(cashSale.status).toBe(201);
    expect(cashSale.data.receipt.cashKop).toBe(40_000);

    const cardSale = await owner.call("POST", "/pos/receipts", {
      clientId: uid(), outletId: outlet.id, tenderedKop: 0, cardKop: 20_000,
      lines: [{ productId: bread.id, qtyMilli: 1000, priceKop: 20_000 }],
    });
    expect(cardSale.status).toBe(201);

    const cin = await owner.call("POST", `/pos/shifts/${shiftId}/cash`, { type: "CASH_IN", amountKop: 5_000, reason: "Размен" });
    expect(cin.status).toBe(201);

    const closed = await owner.call("POST", `/pos/shifts/${shiftId}/close`, { countedCashKop: 55_000 });
    expect(closed.status).toBe(200);
    expect(closed.data.finance?.ok).toBe(true);

    const income = await db.transaction.findMany({ where: { source: "POS_SHIFT", sourceId: shiftId, status: "COMPLETED" } });
    const cashInc = income.find((t) => t.accountId === cashAcc.id);
    const cardInc = income.find((t) => t.accountId === bankAcc.id);
    expect(Number(cashInc!.amountKop)).toBe(40_000);
    expect(Number(cardInc!.amountKop)).toBe(20_000);
    const catCash = await db.financeCategory.findUniqueOrThrow({ where: { id: cashInc!.categoryId! } });
    expect(catCash.name).toBe("Выручка кассы");
    const transfer = await db.transaction.findFirst({ where: { source: "POS_CASH", sourceId: cin.data.op.id, status: "COMPLETED" } });
    expect(transfer).toBeTruthy();
    expect(transfer!.accountId).toBe(safeAcc.id);
    expect(transfer!.toAccountId).toBe(cashAcc.id);
    expect(Number(transfer!.amountKop)).toBe(5_000);

    // Повторный перенос не дублирует.
    const again = await owner.call("POST", "/finance/pos-revenue/backfill", { outletId: outlet.id });
    expect(again.status).toBe(200);
    expect(await db.transaction.count({ where: { source: "POS_SHIFT", sourceId: shiftId, status: "COMPLETED" } })).toBe(2);
    expect(await db.transaction.count({ where: { source: "POS_CASH", sourceId: cin.data.op.id, status: "COMPLETED" } })).toBe(1);

    const report = await owner.call("GET", "/finance/report");
    expect(report.status).toBe(200);
    expect(report.data.pnl.revenue).toBeGreaterThanOrEqual(60_000);
  });

  it("продавец без прав на финансы закрывает смену, и выручка всё равно проводится", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `КассаПрод-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const cashAcc = await db.account.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `КассаП ${tag}`, type: "CASH", openingBalanceKop: BigInt(0), openingDate: new Date("2026-01-01") } });
    const bankAcc = await db.account.create({ data: { legalEntityId: entityId, name: `БанкП ${tag}`, type: "BANK", openingBalanceKop: BigInt(0), openingDate: new Date("2026-01-01") } });
    const cat = await db.productCategory.create({ data: { name: `Прод ${tag}` } });
    const bread = await db.product.create({ data: { name: `БулкаП ${tag}`, priceKop: BigInt(15_000), categoryId: cat.id, outletIds: [outlet.id] } });
    expect((await owner.call("PATCH", "/finance/pos-revenue", {
      outletId: outlet.id, mode: "SHIFT", cashAccountId: cashAcc.id, cardAccountId: bankAcc.id, enabled: true,
    })).status).toBe(200);

    // Продавец работает на кассе точки по PIN (в обычном кабинете касса ему недоступна).
    const seller = await terminalSeller(outlet.id);
    expect((await seller.c.call("GET", "/finance/report")).status).toBe(403);

    const opened = await seller.c.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 });
    expect(opened.status).toBe(201);
    const shiftId = opened.data.shift.id as string;
    expect((await seller.c.call("POST", "/pos/receipts", {
      clientId: uid(), outletId: outlet.id, tenderedKop: 15_000,
      lines: [{ productId: bread.id, qtyMilli: 1000, priceKop: 15_000 }],
    })).status).toBe(201);

    const closed = await seller.c.call("POST", `/pos/shifts/${shiftId}/close`, { countedCashKop: 15_000 });
    expect(closed.status).toBe(200);
    expect(closed.data.shift.status).toBe("CLOSED");
    expect(closed.data.finance?.ok).toBe(true);
    const income = await db.transaction.findMany({ where: { source: "POS_SHIFT", sourceId: shiftId, status: "COMPLETED" } });
    expect(Number(income.find((x) => x.accountId === cashAcc.id)!.amountKop)).toBe(15_000);

    // Нет настроек переноса — смена всё равно закрывается.
    const outlet2 = await db.outlet.create({ data: { legalEntityId: entityId, name: `КассаБезФин-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const bread2 = await db.product.create({ data: { name: `БулкаБ ${tag}`, priceKop: BigInt(10_000), categoryId: cat.id, outletIds: [outlet2.id] } });
    const seller2 = await terminalSeller(outlet2.id);
    const opened2 = await seller2.c.call("POST", "/pos/shifts", { outletId: outlet2.id, openingCashKop: 0 });
    expect(opened2.status).toBe(201);
    await seller2.c.call("POST", "/pos/receipts", { clientId: uid(), outletId: outlet2.id, tenderedKop: 10_000, lines: [{ productId: bread2.id, qtyMilli: 1000, priceKop: 10_000 }] });
    const closed2 = await seller2.c.call("POST", `/pos/shifts/${opened2.data.shift.id}/close`, { countedCashKop: 10_000 });
    expect(closed2.status).toBe(200);
    expect(closed2.data.shift.status).toBe("CLOSED");
    expect(closed2.data.finance?.ok).toBe(false);
    expect(await db.posShift.findUniqueOrThrow({ where: { id: opened2.data.shift.id } }).then((r) => r.status)).toBe("CLOSED");
  });

  it("режим «по дням» не дублирует проводки «по сменам» после смены режима и переноса", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `ДеньФин-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const cashAcc = await db.account.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `КассаД ${tag}`, type: "CASH", openingBalanceKop: BigInt(0), openingDate: new Date("2026-01-01") } });
    const bankAcc = await db.account.create({ data: { legalEntityId: entityId, name: `БанкД ${tag}`, type: "BANK", openingBalanceKop: BigInt(0), openingDate: new Date("2026-01-01") } });
    const cat = await db.productCategory.create({ data: { name: `День ${tag}` } });
    const bread = await db.product.create({ data: { name: `БулкаД ${tag}`, priceKop: BigInt(10_000), categoryId: cat.id, outletIds: [outlet.id] } });
    await owner.call("PATCH", "/finance/pos-revenue", {
      outletId: outlet.id, mode: "SHIFT", cashAccountId: cashAcc.id, cardAccountId: bankAcc.id, enabled: true,
    });
    const opened = await owner.call("POST", "/pos/shifts", { outletId: outlet.id, openingCashKop: 0 });
    await owner.call("POST", "/pos/receipts", { clientId: uid(), outletId: outlet.id, tenderedKop: 10_000, lines: [{ productId: bread.id, qtyMilli: 1000, priceKop: 10_000 }] });
    const closed = await owner.call("POST", `/pos/shifts/${opened.data.shift.id}/close`, {});
    expect(closed.status).toBe(200);
    const shiftIncome = await db.transaction.count({ where: { outletId: outlet.id, source: "POS_SHIFT", status: "COMPLETED" } });
    expect(shiftIncome).toBe(1); // только наличные

    await owner.call("PATCH", "/finance/pos-revenue", {
      outletId: outlet.id, mode: "DAY", cashAccountId: cashAcc.id, cardAccountId: bankAcc.id, enabled: true,
    });
    const bf = await owner.call("POST", "/finance/pos-revenue/backfill", { outletId: outlet.id });
    expect(bf.status).toBe(200);
    expect((await db.transaction.count({ where: { outletId: outlet.id, source: "POS_SHIFT", status: "COMPLETED" } }))).toBe(0);
    expect((await db.transaction.count({ where: { outletId: outlet.id, source: "POS_DAY", status: "COMPLETED" } }))).toBe(1);
    const dayTx = await db.transaction.findFirst({ where: { outletId: outlet.id, source: "POS_DAY", status: "COMPLETED" } });
    expect(Number(dayTx!.amountKop)).toBe(10_000);
  });
});

describe("QA11-BUG-1: перенос выручки кассы — только с финансовыми правами", () => {
  it("ADMIN (settings.manage без finance.*) получает 403 на GET, PATCH и backfill; бухгалтер — 200", async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `QA11-1-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
    const cash = await db.account.create({ data: { legalEntityId: entityId, outletId: outlet.id, name: `Касса ${tag}`, type: "CASH", openingDate: new Date("2026-01-01") } });
    const bank = await db.account.create({ data: { legalEntityId: entityId, name: `Банк ${tag}`, type: "BANK", openingDate: new Date("2026-01-01") } });
    const body = { outletId: outlet.id, mode: "SHIFT", cashAccountId: cash.id, cardAccountId: bank.id, enabled: true };

    const { c: admin } = await userClient("ADMIN");
    expect((await admin.call("GET", "/finance/pos-revenue")).status).toBe(403);
    expect((await admin.call("PATCH", "/finance/pos-revenue", body)).status).toBe(403);
    expect((await admin.call("POST", "/finance/pos-revenue/backfill", { outletId: outlet.id })).status).toBe(403);
    expect(await db.posFinanceSettings.findUnique({ where: { outletId: outlet.id } })).toBeNull();

    const { c: acc } = await userClient("ACCOUNTANT", { entities: [entityId] });
    expect((await acc.call("GET", "/finance/pos-revenue")).status).toBe(200);
    expect((await acc.call("PATCH", "/finance/pos-revenue", body)).status).toBe(200);
    expect((await acc.call("POST", "/finance/pos-revenue/backfill", { outletId: outlet.id })).status).toBe(200);
  });
});
