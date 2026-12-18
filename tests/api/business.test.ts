import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, userClient, type Client } from "../support/api";
import { db } from "@/server/db";

const RUN = Date.now().toString(36);
let owner: Client;
let entityId: string;
let accountId: string;

beforeAll(async () => {
  owner = await ownerClient();
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  const acc = await owner.call("POST", "/accounts", { legalEntityId: entityId, name: "Расчётный счёт (тест)", type: "BANK", openingDate: "2026-01-01", openingBalanceKop: 1_000_000 });
  accountId = acc.data.id;
});

describe("сид: проект открытия", () => {
  it("содержит «Покупка готового бизнеса» 3 000 000 ₽, план, не оплачено", async () => {
    const list = await owner.call("GET", "/projects");
    const project = list.data.find((p: { name: string }) => p.name === "Открытие пекарни в Санкт-Петербурге");
    expect(project).toBeTruthy();
    const full = await owner.call("GET", `/projects/${project.id}`);
    const item = full.data.items.find((i: { name: string }) => i.name === "Покупка готового бизнеса");
    expect(item.plannedKop).toBe(300_000_000);
    expect(item.status).toBe("PLANNED");
    expect(item.figures.paymentStatus).toBe("UNPAID");
    expect(item.figures.paid).toBe(0);
  });
});

describe("смета открытия: оплаты и подтверждение", () => {
  it("неподтверждённая оплата не влияет на факт; подтверждение создаёт операцию CAPEX один раз", async () => {
    const cats = await owner.call("GET", "/opening/categories");
    const proj = await owner.call("POST", "/projects", { legalEntityId: entityId, name: `Тестовый проект ${RUN}`, city: "Санкт-Петербург", status: "ACTIVE", budgetLimitKop: 100_000 });
    expect(proj.status).toBe(201);
    const item = await owner.call("POST", `/projects/${proj.data.id}/items`, { categoryId: cats.data[0].id, name: "Печь", plannedKop: 80_000 });
    expect(item.status).toBe(201);
    const pay = await owner.call("POST", `/budget-items/${item.data.id}/payments`, { amountKop: 50_000, paidAt: "2026-01-10" });
    expect(pay.status).toBe(201);
    let full = await owner.call("GET", `/projects/${proj.data.id}`);
    expect(full.data.summary.paid).toBe(0);
    expect(full.data.summary.unconfirmed).toBe(50_000);

    const conf = await owner.call("POST", `/budget-payments/${pay.data.id}/confirm`, { accountId });
    expect(conf.status).toBe(200);
    expect(conf.data.transactionId).toBeTruthy();
    expect((await owner.call("POST", `/budget-payments/${pay.data.id}/confirm`, { accountId })).status).toBe(400);
    const tx = await db.transaction.findUniqueOrThrow({ where: { id: conf.data.transactionId }, include: { category: true } });
    expect(tx.kind).toBe("EXPENSE");
    expect(Number(tx.amountKop)).toBe(50_000);
    expect(tx.category?.group).toBe("CAPEX");

    full = await owner.call("GET", `/projects/${proj.data.id}`);
    expect(full.data.summary.paid).toBe(50_000);
    expect(full.data.summary.remaining).toBe(30_000);

    // Превышение плана → предупреждение
    await owner.call("PATCH", `/budget-items/${item.data.id}`, { actualCostKop: 120_000 });
    full = await owner.call("GET", `/projects/${proj.data.id}`);
    const types = full.data.summary.warnings.map((w: { type: string }) => w.type);
    expect(types).toContain("ITEM_OVER_PLAN");
    expect(types).toContain("FACT_OVER_LIMIT");

    // Связанную оплату нельзя удалить, пока жива операция
    expect((await owner.call("DELETE", `/budget-payments/${pay.data.id}`)).status).toBe(400);
  });

  it("валидация: отрицательная сумма и пустое название отклоняются", async () => {
    const list = await owner.call("GET", "/projects");
    const cats = await owner.call("GET", "/opening/categories");
    const r = await owner.call("POST", `/projects/${list.data[0].id}/items`, { categoryId: cats.data[0].id, name: "", plannedKop: -5 });
    expect(r.status).toBe(400);
    expect(r.data.error.code).toBe("validation");
  });
});

describe("финансы: согласование и отчёты", () => {
  it("заявка управляющего уходит на согласование, видна только ему; финменеджер и гендиректор согласуют, остальные роли — нет", async () => {
    const { c: manager } = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId: (await db.outlet.findFirstOrThrow({ where: { legalEntityId: entityId } })).id });
    const req = await manager.call("POST", "/transactions", { kind: "EXPENSE", status: "COMPLETED", amountKop: 25_000, date: "2026-01-20", accountId, description: "Упаковка", recurrence: "NONE" });
    expect(req.status).toBe(201);
    expect(req.data.status).toBe("PENDING_APPROVAL");
    expect((await manager.call("POST", "/transactions", { kind: "INCOME", status: "COMPLETED", amountKop: 1, date: "2026-01-20", accountId, description: "x", recurrence: "NONE" })).status).toBe(403);
    const mine = await manager.call("GET", "/transactions");
    expect(mine.data.every((t: { createdById: string }) => t.createdById === req.data.createdById)).toBe(true);
    expect((await manager.call("POST", `/transactions/${req.data.id}/approve`, { decision: "approve" })).status).toBe(403);

    for (const role of ["ACCOUNTANT", "OUTLET_MANAGER", "SELLER"] as const) {
      const { c: other } = await userClient(role, { entities: [entityId] });
      expect((await other.call("POST", `/transactions/${req.data.id}/approve`, { decision: "approve" })).status, role).toBe(403);
    }
    const { c: fm } = await userClient("FINANCE_MANAGER", { entities: [entityId] });
    const ap = await fm.call("POST", `/transactions/${req.data.id}/approve`, { decision: "approve" });
    expect(ap.status, JSON.stringify(ap.data)).toBe(200);
    expect(ap.data.status).toBe("PLANNED");
    expect(ap.data.approvedById).toBeTruthy();
    const { c: ceo } = await userClient("CEO");
    const req2 = await manager.call("POST", "/transactions", { kind: "EXPENSE", status: "COMPLETED", amountKop: 10_000, date: "2026-01-20", accountId, description: "Пакеты", recurrence: "NONE" });
    expect((await ceo.call("POST", `/transactions/${req2.data.id}/approve`, { decision: "approve" })).data.status).toBe("PLANNED");
    expect((await fm.call("PATCH", `/transactions/${req.data.id}`, { status: "COMPLETED" })).data.status).toBe("COMPLETED");
  });

  it("финменеджер: свою заявку сам не согласует (четыре глаза), чужую согласует и отклоняет; путь к «Проведено» не обходит согласование", async () => {
    const { c: fm, user } = await userClient("FINANCE_MANAGER", { entities: [entityId] });
    const own = await fm.call("POST", "/transactions", { kind: "EXPENSE", status: "COMPLETED", amountKop: 700, date: "2026-01-21", accountId, description: "Расход финменеджера", recurrence: "NONE" });
    expect(own.status).toBe(201);
    expect(own.data.status).toBe("PENDING_APPROVAL");
    expect((await fm.call("POST", `/transactions/${own.data.id}/approve`, { decision: "approve" })).status).toBe(403);
    expect((await db.transaction.findUniqueOrThrow({ where: { id: own.data.id } })).status).toBe("PENDING_APPROVAL");
    const { c: acc } = await userClient("ACCOUNTANT", { entities: [entityId] });
    const theirs = await acc.call("POST", "/transactions", { kind: "EXPENSE", status: "COMPLETED", amountKop: 800, date: "2026-01-21", accountId, description: "Заявка бухгалтера", recurrence: "NONE" });
    const rej = await fm.call("POST", `/transactions/${theirs.data.id}/approve`, { decision: "reject" });
    expect(rej.status).toBe(200);
    expect(rej.data.status).toBe("CANCELLED");
    expect((await owner.call("POST", `/transactions/${own.data.id}/approve`, { decision: "approve" })).data.status).toBe("PLANNED");
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "transaction.rejected", entityId: theirs.data.id } });
    expect(log.userId).toBe(user.id);
  });

  it("бухгалтер без права согласования: расход уходит на согласование", async () => {
    const { c } = await userClient("ACCOUNTANT", { entities: [entityId] });
    const r = await c.call("POST", "/transactions", { kind: "EXPENSE", status: "COMPLETED", amountKop: 100, date: "2026-01-21", accountId, description: "Канцтовары", recurrence: "NONE" });
    expect(r.data.status).toBe("PENDING_APPROVAL");
    const inc = await c.call("POST", "/transactions", { kind: "INCOME", status: "COMPLETED", amountKop: 100, date: "2026-01-21", accountId, description: "Возврат", recurrence: "NONE" });
    expect(inc.data.status).toBe("COMPLETED");
  });

  it("перевод: категория запрещена, счёт получателя обязателен", async () => {
    expect((await owner.call("POST", "/transactions", { kind: "TRANSFER", status: "COMPLETED", amountKop: 100, date: "2026-01-22", accountId, description: "Инкассация", recurrence: "NONE" })).status).toBe(400);
  });

  it("отчёт: остаток, P&L, календарь", async () => {
    // База тестов не очищается между запусками — P&L проверяется по приросту.
    const url = "/finance/report?from=2026-01-01&to=2026-01-31";
    const before = await owner.call("GET", url);
    const cats = await owner.call("GET", "/finance-categories");
    const revenue = cats.data.find((c: { group: string }) => c.group === "REVENUE");
    await owner.call("POST", "/transactions", { kind: "INCOME", status: "COMPLETED", amountKop: 200_000, date: "2026-01-25", accountId, categoryId: revenue.id, description: "Выручка", recurrence: "NONE" });
    await owner.call("POST", "/transactions", { kind: "EXPENSE", status: "PLANNED", amountKop: 70_000, date: "2099-01-05", accountId, description: `Аренда ${RUN}`, recurrence: "MONTHLY" });
    const r = await owner.call("GET", url);
    expect(r.status).toBe(200);
    expect(r.data.pnl.revenue - before.data.pnl.revenue).toBe(200_000);
    expect(r.data.pnl.capex).toBeGreaterThanOrEqual(50_000);
    const bal = r.data.balances.find((b: { id: string }) => b.id === accountId);
    // 1 000 000 начальный − 50 000 оплата печи − 25 000 упаковка + 100 возврат + 200 000 выручка
    expect(bal.balanceKop).toBe(1_000_000 - 50_000 - 25_000 + 100 + 200_000);
    const cal = await owner.call("GET", "/finance/calendar?from=2099-01-01&to=2099-03-31");
    expect(cal.data.entries.filter((e: { description: string }) => e.description === `Аренда ${RUN}`)).toHaveLength(3);
  });

  it("импорт выписки: предпросмотр, загрузка, повторная загрузка без дублей", async () => {
    const csv = "Дата;Сумма;Назначение;Контрагент\n02.02.2026;-1500,00;Мука;ООО Мельница\n03.02.2026;3000;Выручка;\n03.02.2026;3000;Выручка;\n";
    const form = () => {
      const fd = new FormData();
      fd.set("file", new File([csv], "statement.csv", { type: "text/csv" }));
      fd.set("accountId", accountId);
      return fd;
    };
    const f1 = form(); f1.set("mode", "preview");
    const prev = await owner.call("POST", "/finance/import", f1);
    expect(prev.status).toBe(200);
    expect(prev.data.total).toBe(3);
    const f2 = form(); f2.set("mode", "commit");
    expect((await owner.call("POST", "/finance/import", f2)).data.imported).toBe(3);
    const f3 = form(); f3.set("mode", "commit");
    const again = await owner.call("POST", "/finance/import", f3);
    expect(again.data.imported).toBe(0);
    expect(again.data.skipped).toBe(3);
  });

  it("экспорт в Excel и PDF", async () => {
    const x = await owner.call("GET", "/export/transactions?from=2026-01-01&to=2026-12-31&format=xlsx");
    expect(x.status).toBe(200);
    expect(x.res.headers.get("content-type")).toContain("spreadsheetml");
    const buf = Buffer.from(await x.res.arrayBuffer());
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const p = await owner.call("GET", "/export/pnl?from=2026-01-01&to=2026-12-31&format=pdf");
    expect(Buffer.from(await p.res.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    const { c: seller } = await userClient("SELLER", { entities: [entityId] });
    expect((await seller.call("GET", "/export/transactions?format=xlsx")).status).toBe(403);
  });
});

describe("инвестиции", () => {
  it("доли не предполагаются; заём отдельно от вклада", async () => {
    const p = await owner.call("POST", "/participants", { legalEntityId: entityId, displayName: `Участник А ${RUN}`, shareStatus: "NOT_DEFINED" });
    expect(p.status).toBe(201);
    expect(p.data.shareBp).toBeNull();
    await owner.call("POST", `/participants/${p.data.id}/contributions`, { type: "CASH", purpose: "CHARTER_CAPITAL", amountKop: 1_000_000, date: "2026-01-10", status: "COMPLETED" });
    const loan = await owner.call("POST", `/participants/${p.data.id}/loans`, { principalKop: 5_000_000, issuedAt: "2026-01-10", status: "ACTIVE" });
    await owner.call("POST", `/loans/${loan.data.id}/repayments`, { amountKop: 1_000_000, date: "2026-02-10" });
    const ov = await owner.call("GET", "/investments");
    const row = ov.data.participants.find((x: { id: string }) => x.id === p.data.id);
    expect(row.figures.charterPaid).toBe(1_000_000);
    expect(row.figures.loansOutstanding).toBe(4_000_000);
    expect(ov.data.shares.complete).toBe(false);
    const { c: acc } = await userClient("ACCOUNTANT", { entities: [entityId] });
    expect((await acc.call("POST", "/participants", { legalEntityId: entityId, displayName: "X" })).status).toBe(403);
  });
});

describe("поставщики и журнал", () => {
  it("сравнение цен выбирает лучшую последнюю цену", async () => {
    const a = await owner.call("POST", "/suppliers", { name: `Мельница А ${RUN}`, inn: "7801234567" });
    const b = await owner.call("POST", "/suppliers", { name: `Мельница Б ${RUN}` });
    await owner.call("POST", `/suppliers/${a.data.id}/prices`, { itemName: `Мука в/с ${RUN}`, unit: "кг", priceKop: 4500, validFrom: "2026-01-01" });
    await owner.call("POST", `/suppliers/${a.data.id}/prices`, { itemName: `мука  в/с ${RUN}`, unit: "кг", priceKop: 5200, validFrom: "2026-02-01" });
    await owner.call("POST", `/suppliers/${b.data.id}/prices`, { itemName: `Мука В/С ${RUN}`, unit: "кг", priceKop: 4900, validFrom: "2026-01-15" });
    const cmp = await owner.call("GET", "/suppliers/compare");
    const g = cmp.data.find((x: { itemName: string }) => x.itemName.toLowerCase().endsWith(RUN));
    expect(g.offers.map((o: { supplierName: string; priceKop: number }) => [o.supplierName, o.priceKop])).toEqual([[`Мельница Б ${RUN}`, 4900], [`Мельница А ${RUN}`, 5200]]);
    expect((await owner.call("POST", "/suppliers", { name: "Плохой ИНН", inn: "123" })).status).toBe(400);
  });

  it("действия пишутся в журнал без секретов", async () => {
    const log = await owner.call("GET", "/audit?limit=500");
    const actions = log.data.rows.map((r: { action: string }) => r.action);
    for (const a of ["auth.login", "budget_payment.confirmed", "transaction.approved", "finance.imported", "supplier.created", "participant.created"]) expect(actions, a).toContain(a);
    expect(JSON.stringify(log.data)).not.toMatch(/passwordHash|totpSecret|tokenHash/);
  });
});
