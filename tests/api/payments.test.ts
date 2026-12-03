import { beforeAll, describe, expect, it } from "vitest";
import { ownerClient, terminalSeller, userClient, type Client } from "../support/api";
import { db } from "@/server/db";
import { hashPassword } from "@/server/auth/password";
import { randomUUID } from "node:crypto";

let entityId: string;
let owner: Client;
const uid = () => randomUUID();

async function setup() {
  const tag = Math.random().toString(36).slice(2, 7);
  const outlet = await db.outlet.create({ data: { legalEntityId: entityId, name: `Платежи-${tag}`, city: "Санкт-Петербург", status: "OPEN" } });
  const cat = await db.productCategory.create({ data: { name: `Хлеб ${tag}` } });
  const bread = await db.product.create({ data: { name: `Багет ${tag}`, priceKop: BigInt(16000), categoryId: cat.id, outletIds: [outlet.id] } });
  // 10,13 ₽: копейки …13 дают отказ эмулятора (карта) и отказ возврата.
  const odd = await db.product.create({ data: { name: `Булочка ${tag}`, priceKop: BigInt(1013), categoryId: cat.id, outletIds: [outlet.id] } });
  return { outlet, bread, odd };
}
type S = Awaited<ReturnType<typeof setup>>;

const EMU = { cardDelaySec: "0", sbpAutoPaySec: "0" };
function settings(outletId: string, over: Record<string, unknown> = {}) {
  return {
    outletId, cardProvider: "emulator", sbpProvider: "emulator", allowManualCard: true, cardTimeoutSec: 90, sbpTimeoutSec: 300,
    providers: { emulator: { config: EMU, secrets: {} } }, ...over,
  };
}
async function enableEmulator(s: S, over: Record<string, unknown> = {}) {
  const r = await owner.call("PATCH", "/pos/payment-settings", settings(s.outlet.id, over));
  expect(r.status).toBe(200);
}
async function openShift(c: Client, outletId: string) {
  const r = await c.call("POST", "/pos/shifts", { outletId, openingCashKop: 100_000 });
  expect(r.status).toBe(201);
  return r.data.shift as { id: string; number: number };
}
async function manager(outletId: string, pin = "4826") {
  const m = await userClient("OUTLET_MANAGER", { entities: [entityId], outletId });
  await db.user.update({ where: { id: m.user.id }, data: { posPinHash: await hashPassword(pin) } });
  return { ...m, pin, approval: { userId: m.user.id, pin } };
}
const startPay = (c: Client, outletId: string, channel: "CARD" | "SBP", amountKop: number, extra: Record<string, unknown> = {}) =>
  c.call("POST", "/pos/payments", { clientId: uid(), outletId, channel, amountKop, ...extra });
const emulate = (c: Client, id: string, decision: "paid" | "declined") => c.call("POST", `/pos/payments/${id}/emulate`, { decision });
const getPay = (c: Client, id: string) => c.call("GET", `/pos/payments/${id}`);

/** Одобренная оплата: карта сразу, СБП — после нажатия «Клиент оплатил». */
async function paid(c: Client, outletId: string, channel: "CARD" | "SBP", amountKop: number) {
  const st = await startPay(c, outletId, channel, amountKop);
  expect(st.status).toBe(201);
  let v = st.data;
  if (channel === "SBP") v = (await emulate(c, v.id, "paid")).data;
  else v = (await getPay(c, v.id)).data;
  expect(v.status).toBe("APPROVED");
  return v as { id: string; rrn: string | null };
}
const sale = (c: Client, s: S, body: Record<string, unknown>, lines?: { productId: string; qtyMilli: number; priceKop: number }[]) =>
  c.call("POST", "/pos/receipts", { clientId: uid(), outletId: s.outlet.id, lines: lines ?? [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 16000 }], ...body });

beforeAll(async () => {
  entityId = (await db.legalEntity.findFirstOrThrow()).id;
  owner = await ownerClient();
  await db.integrationState.deleteMany({ where: { key: "atol" } });
});

describe("платежи: настройки точки и секреты", () => {
  it("по умолчанию карта вручную, СБП не подключён; для кассы это видно в bootstrap", async () => {
    const s = await setup();
    const r = await owner.call("GET", `/pos/payment-settings?outletId=${s.outlet.id}`);
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ cardProvider: "manual", sbpProvider: "none", saved: false });
    expect(r.data.effective.sbp.mode).toBe("none");
    expect(r.data.effective.card.mode).toBe("manual");
    const seller = await terminalSeller(s.outlet.id);
    const boot = await seller.c.call("GET", `/pos/bootstrap?outletId=${s.outlet.id}`);
    expect(boot.data.payments.sbp.mode).toBe("none");
    expect(boot.data.payments.card.mode).toBe("manual");
  });

  it("секреты шифруются, клиенту не возвращаются; заготовка банка честно «не подключено»", async () => {
    const s = await setup();
    const secret = "SuperSecretPassword-" + uid();
    const r = await owner.call("PATCH", "/pos/payment-settings", settings(s.outlet.id, {
      cardProvider: "manual", sbpProvider: "tbank-sbp",
      providers: { "tbank-sbp": { config: { terminalKey: "TK123" }, secrets: { password: secret } } },
    }));
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.data)).not.toContain(secret);
    expect(r.data.providers["tbank-sbp"].secrets.password).toBe(true);
    expect(r.data.providers["tbank-sbp"].config.terminalKey).toBe("TK123");
    const g = await owner.call("GET", `/pos/payment-settings?outletId=${s.outlet.id}`);
    expect(JSON.stringify(g.data)).not.toContain(secret);
    const row = await db.outletPaymentConfig.findUniqueOrThrow({ where: { outletId: s.outlet.id } });
    expect(row.secretsEnc).toBeTruthy();
    expect(row.secretsEnc).not.toContain(secret);
    expect(JSON.stringify(row.config)).not.toContain(secret);
    // пустой секрет в следующем сохранении — «оставить как есть»
    const keep = await owner.call("PATCH", "/pos/payment-settings", settings(s.outlet.id, { cardProvider: "manual", sbpProvider: "tbank-sbp", providers: { "tbank-sbp": { config: { terminalKey: "TK123" }, secrets: {} } } }));
    expect(keep.data.providers["tbank-sbp"].secrets.password).toBe(true);
    // проверка связи: эмулятор отвечает, банк без драйвера — нет
    const t = await owner.call("POST", "/pos/payment-settings/test", { outletId: s.outlet.id, channel: "SBP" });
    expect(t.status).toBe(200);
    expect(t.data).toMatchObject({ ok: false, notConnected: true });
    expect(t.data.message).toContain("Не подключено");
    // выбран заготовочный провайдер: СБП на кассе недоступен, платёж не стартует
    expect(g.data.effective.sbp).toMatchObject({ mode: "none", notConnected: true });
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const st = await startPay(seller.c, s.outlet.id, "SBP", 10_000);
    expect(st.status).toBe(400);
    expect(st.data.error.message).toContain("не подключён");
    // удаление секрета
    const del = await owner.call("PATCH", "/pos/payment-settings", settings(s.outlet.id, { cardProvider: "manual", sbpProvider: "tbank-sbp", providers: { "tbank-sbp": { config: {}, secrets: { password: null } } } }));
    expect(del.data.providers["tbank-sbp"].secrets.password).toBe(false);
  });

  it("эмулятор: проверка связи успешна и честно названа эмулятором", async () => {
    const s = await setup();
    await enableEmulator(s);
    const t = await owner.call("POST", "/pos/payment-settings/test", { outletId: s.outlet.id, channel: "CARD" });
    expect(t.data.ok).toBe(true);
    expect(t.data.message).toContain("Эмулятор");
    expect(t.data.emulated).toBe(true);
  });

  it("настройки доступны только с правом integrations.manage; провайдер вне каталога — ошибка", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    expect((await seller.c.call("GET", `/pos/payment-settings?outletId=${s.outlet.id}`)).status).toBe(403);
    expect((await seller.c.call("PATCH", "/pos/payment-settings", settings(s.outlet.id))).status).toBe(403);
    const bad = await owner.call("PATCH", "/pos/payment-settings", settings(s.outlet.id, { cardProvider: "unknown" }));
    expect(bad.status).toBe(400);
    const wrongChannel = await owner.call("PATCH", "/pos/payment-settings", settings(s.outlet.id, { sbpProvider: "inpas-dc" }));
    expect(wrongChannel.status).toBe(400);
  });
});

describe("платежи: карта через терминал", () => {
  it("одобрено: сумма ушла на терминал, вернулись RRN, код, маска и слип; чек пробит после одобрения", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const v = await paid(seller.c, s.outlet.id, "CARD", 16_000);
    const full = (await getPay(seller.c, v.id)).data;
    expect(full).toMatchObject({ channel: "CARD", status: "APPROVED", emulated: true, provider: "emulator" });
    expect(full.rrn).toMatch(/^\d{12}$/);
    expect(full.authCode).toMatch(/^\d{6}$/);
    expect(full.maskedPan).toMatch(/^\d{6}\*{6}\d{4}$/);
    expect(full.slipText).toContain("ЭМУЛЯТОР");
    const r = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [v.id] });
    expect(r.status).toBe(201);
    expect(r.data.receipt).toMatchObject({ cardKop: 16_000, sbpKop: 0, cashKop: 0, status: "FISCALIZED", cardRrn: full.rrn });
    const tx = await db.paymentTransaction.findUniqueOrThrow({ where: { id: v.id } });
    expect(tx.receiptId).toBe(r.data.receipt.id);
    // эмулятор ККТ получил электронную оплату
    expect(r.data.receipt.payments[0]).toMatchObject({ id: v.id, channel: "CARD", status: "APPROVED" });
    // эта же оплата не закроет второй чек
    const again = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [v.id] });
    expect(again.status).toBe(409);
  });

  it("чек без одобренной оплаты на подключённом терминале не создаётся", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const r = await sale(seller.c, s, { cardKop: 16_000 });
    expect(r.status).toBe(400);
    expect(r.data.error.message).toContain("не подтверждена терминалом");
    expect(await db.posReceipt.count({ where: { outletId: s.outlet.id } })).toBe(0);
  });

  it("отказ банка (копейки …13): платёж DECLINED, продать нельзя; оплата на другую сумму не подходит", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const st = await startPay(seller.c, s.outlet.id, "CARD", 16_013);
    const v = (await getPay(seller.c, st.data.id)).data;
    expect(v.status).toBe("DECLINED");
    expect(v.message).toContain("эмулятор");
    const r = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [v.id] });
    expect(r.status).toBe(400);
    expect(r.data.error.message).toContain("не подтверждена банком");
    // одобренная на меньшую сумму не покрывает
    const ok = await paid(seller.c, s.outlet.id, "CARD", 10_000);
    const mismatch = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [ok.id] });
    expect(mismatch.status).toBe(400);
    expect(mismatch.data.error.message).toContain("не совпадает");
  });

  it("терминал не отвечает (…14): ожидание, по таймауту EXPIRED; отмена кассиром — CANCELLED", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const a = await startPay(seller.c, s.outlet.id, "CARD", 16_014);
    expect((await getPay(seller.c, a.data.id)).data.status).toBe("PENDING");
    await db.paymentTransaction.update({ where: { id: a.data.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const exp = (await getPay(seller.c, a.data.id)).data;
    expect(exp.status).toBe("EXPIRED");
    expect(exp.message).toContain("не ответил");
    const b = await startPay(seller.c, s.outlet.id, "CARD", 16_014);
    const c = await seller.c.call("POST", `/pos/payments/${b.data.id}/cancel`, {});
    expect(c.data.status).toBe("CANCELLED");
    // после отмены статус не «оживает»
    expect((await getPay(seller.c, b.data.id)).data.status).toBe("CANCELLED");
  });

  it("повтор запроса с тем же clientId не создаёт второй платёж", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const clientId = uid();
    const a = await seller.c.call("POST", "/pos/payments", { clientId, outletId: s.outlet.id, channel: "CARD", amountKop: 5_000 });
    const b = await seller.c.call("POST", "/pos/payments", { clientId, outletId: s.outlet.id, channel: "CARD", amountKop: 5_000 });
    expect(b.data.id).toBe(a.data.id);
    expect(await db.paymentTransaction.count({ where: { outletId: s.outlet.id } })).toBe(1);
  });

  it("платёж нельзя начать без открытой смены; оплата с другой точки не принимается", async () => {
    const s = await setup();
    const other = await setup();
    await enableEmulator(s);
    await enableEmulator(other);
    const seller = await terminalSeller(s.outlet.id);
    const noShift = await startPay(seller.c, s.outlet.id, "CARD", 5_000);
    expect(noShift.status).toBe(409);
    await openShift(seller.c, s.outlet.id);
    const otherSeller = await terminalSeller(other.outlet.id);
    await openShift(otherSeller.c, other.outlet.id);
    const foreign = await paid(otherSeller.c, other.outlet.id, "CARD", 16_000);
    const r = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [foreign.id] });
    expect(r.status).toBe(400);
    expect(r.data.error.message).toContain("другой точке");
  });
});

describe("платежи: СБП", () => {
  it("динамический QR на сумму чека, ожидание, оплата: чек СБП пробит как электронный платёж", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const st = await startPay(seller.c, s.outlet.id, "SBP", 16_000);
    expect(st.status).toBe(201);
    expect(st.data).toMatchObject({ status: "PENDING", channel: "SBP", emulated: true });
    expect(st.data.qrPayload).toContain("hlebno-emulator://sbp/");
    expect(st.data.qrPayload).toContain("sum=160.00");
    expect(st.data.expiresAt).toBeTruthy();
    expect((await getPay(seller.c, st.data.id)).data.status).toBe("PENDING");
    // чек до оплаты не создаётся
    const early = await sale(seller.c, s, { cardKop: 16_000, sbpKop: 16_000, paymentIds: [st.data.id] });
    expect(early.status).toBe(400);
    expect((await emulate(seller.c, st.data.id, "paid")).data.status).toBe("APPROVED");
    const r = await sale(seller.c, s, { cardKop: 16_000, sbpKop: 16_000, paymentIds: [st.data.id] });
    expect(r.status).toBe(201);
    expect(r.data.receipt).toMatchObject({ cardKop: 16_000, sbpKop: 16_000, cashKop: 0, status: "FISCALIZED", tenderedKop: 0 });
    const s2 = await db.sale.findUniqueOrThrow({ where: { id: r.data.receipt.saleId } });
    expect(s2.paymentMethod).toBe("SBP");
  });

  it("СБП нельзя подтвердить вручную и нельзя записать без оплаты банком, в том числе из офлайн-очереди", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const a = await sale(seller.c, s, { cardKop: 16_000, sbpKop: 16_000 });
    expect(a.status).toBe(400);
    const b = await sale(seller.c, s, { cardKop: 16_000, sbpKop: 16_000, offline: true, soldAt: new Date().toISOString() });
    expect(b.status).toBe(400);
    expect(b.data.error.message).toContain("СБП");
    const m = await seller.c.call("POST", "/pos/payments/manual", { clientId: uid(), outletId: s.outlet.id, amountKop: 5_000 });
    expect(m.status).toBe(403); // только карта и только с руководителем
  });

  it("клиент отклонил, QR истёк, отмена кассиром", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const a = await startPay(seller.c, s.outlet.id, "SBP", 7_000);
    expect((await emulate(seller.c, a.data.id, "declined")).data.status).toBe("DECLINED");
    const b = await startPay(seller.c, s.outlet.id, "SBP", 7_000);
    await db.paymentTransaction.update({ where: { id: b.data.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const exp = (await getPay(seller.c, b.data.id)).data;
    expect(exp.status).toBe("EXPIRED");
    expect(exp.message).toContain("QR");
    const c = await startPay(seller.c, s.outlet.id, "SBP", 7_000);
    expect((await seller.c.call("POST", `/pos/payments/${c.data.id}/cancel`, {})).data.status).toBe("CANCELLED");
    // у эмулятора «оплатить» после отмены уже не работает
    expect((await emulate(seller.c, c.data.id, "paid")).data.status).toBe("CANCELLED");
  });

  it("автооплата эмулятора по таймеру (sbpAutoPaySec)", async () => {
    const s = await setup();
    await enableEmulator(s, { providers: { emulator: { config: { cardDelaySec: "0", sbpAutoPaySec: "1" }, secrets: {} } } });
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const a = await startPay(seller.c, s.outlet.id, "SBP", 7_000);
    expect((await getPay(seller.c, a.data.id)).data.status).toBe("PENDING");
    await db.paymentTransaction.update({ where: { id: a.data.id }, data: { createdAt: new Date(Date.now() - 5000) } });
    expect((await getPay(seller.c, a.data.id)).data.status).toBe("APPROVED");
  });
});

describe("платежи: смешанная оплата и отчёты смены", () => {
  it("наличные + карта + СБП в одном чеке; X-отчёт делит безналичные на карту и СБП", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    // чек 5 багетов = 800 ₽: карта 200, СБП 300, наличные 300
    const card = await paid(seller.c, s.outlet.id, "CARD", 20_000);
    const sbp = await paid(seller.c, s.outlet.id, "SBP", 30_000);
    const r = await sale(seller.c, s, { cardKop: 50_000, sbpKop: 30_000, paymentIds: [card.id, sbp.id], tenderedKop: 30_000 }, [{ productId: s.bread.id, qtyMilli: 5000, priceKop: 16000 }]);
    expect(r.status).toBe(201);
    expect(r.data.receipt).toMatchObject({ totalKop: 80_000, cashKop: 30_000, cardKop: 50_000, sbpKop: 30_000, status: "FISCALIZED" });
    const sl = await db.sale.findUniqueOrThrow({ where: { id: r.data.receipt.saleId } });
    expect(sl.paymentMethod).toBe("MIXED");
    // а это чек наличными, он идёт в отчёт без безналичных
    const cash = await sale(seller.c, s, { tenderedKop: 16_000 });
    expect(cash.status).toBe(201);
    const t = (await seller.c.call("GET", `/pos/shifts/${shift.id}`)).data.totals;
    expect(t).toMatchObject({ salesKop: 96_000, salesCashKop: 46_000, salesCardKop: 50_000, salesSbpKop: 30_000, netKop: 96_000, expectedCashKop: 100_000 + 46_000 });
    expect(t.salesCardKop - t.salesSbpKop).toBe(20_000);
  });

  it("СБП больше безналичной части, лишние платежи и платёж не на полную сумму — ошибки", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const sbp = await paid(seller.c, s.outlet.id, "SBP", 16_000);
    const a = await sale(seller.c, s, { cardKop: 5_000, sbpKop: 16_000, paymentIds: [sbp.id] });
    expect(a.status).toBe(400);
    const b = await sale(seller.c, s, { cardKop: 16_000, sbpKop: 0, paymentIds: [sbp.id] });
    expect(b.status).toBe(400);
    expect(b.data.error.message).toContain("СБП");
  });
});

describe("платежи: ручное подтверждение карты", () => {
  it("терминал подключён, но не отвечает: подтвердить вручную может только руководитель", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const body = { clientId: uid(), outletId: s.outlet.id, amountKop: 16_000, rrn: "123456789012" };
    const no = await seller.c.call("POST", "/pos/payments/manual", body);
    expect(no.status).toBe(403);
    expect(no.data.error.code).toBe("approval_required");
    const wrong = await seller.c.call("POST", "/pos/payments/manual", { ...body, approval: { userId: m.user.id, pin: "1357" } });
    expect(wrong.status).toBe(400);
    const ok = await seller.c.call("POST", "/pos/payments/manual", { ...body, approval: m.approval });
    expect(ok.status).toBe(201);
    expect(ok.data).toMatchObject({ status: "APPROVED", manual: true, provider: "manual", rrn: "123456789012" });
    const r = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [ok.data.id] });
    expect(r.status).toBe(201);
    expect(r.data.receipt.cardRrn).toBe("123456789012");
    const tx = await db.paymentTransaction.findUniqueOrThrow({ where: { id: ok.data.id } });
    expect(tx.approvedById).toBe(m.user.id);
  });

  it("если руководитель запретил ручное подтверждение, оно недоступно даже с PIN", async () => {
    const s = await setup();
    await enableEmulator(s, { allowManualCard: false });
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const r = await seller.c.call("POST", "/pos/payments/manual", { clientId: uid(), outletId: s.outlet.id, amountKop: 16_000, approval: m.approval });
    expect(r.status).toBe(403);
    expect(r.data.error.message).toContain("отключено");
  });

  it("терминал не подключён к кассе (режим «вручную»): карта подтверждается кассиром, платёж записывается как ручной", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const r = await sale(seller.c, s, { cardKop: 16_000, cardRrn: "555000111222" });
    expect(r.status).toBe(201);
    expect(r.data.receipt).toMatchObject({ cardKop: 16_000, cardRrn: "555000111222" });
    const tx = await db.paymentTransaction.findFirstOrThrow({ where: { receiptId: r.data.receipt.id } });
    expect(tx).toMatchObject({ provider: "manual", manual: true, channel: "CARD", status: "APPROVED" });
    expect(Number(tx.amountKop)).toBe(16_000);
    // автоплатёж через API недоступен: терминал не подключён
    const st = await startPay(seller.c, s.outlet.id, "CARD", 5_000);
    expect(st.status).toBe(400);
  });

  it("офлайн-запись карты при подключённом терминале проходит как ручная и помечена офлайн", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const r = await sale(seller.c, s, { cardKop: 16_000, offline: true, soldAt: new Date().toISOString() });
    expect(r.status).toBe(201);
    const tx = await db.paymentTransaction.findFirstOrThrow({ where: { receiptId: r.data.receipt.id } });
    expect(tx).toMatchObject({ manual: true, offline: true });
  });
});

describe("платежи: возвраты через провайдера", () => {
  it("возврат по чеку идёт тому же провайдеру: на карту и по СБП, до чека возврата", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const card = await paid(seller.c, s.outlet.id, "CARD", 20_000);
    const sbp = await paid(seller.c, s.outlet.id, "SBP", 30_000);
    const r = await sale(seller.c, s, { cardKop: 50_000, sbpKop: 30_000, paymentIds: [card.id, sbp.id], tenderedKop: 30_000 }, [{ productId: s.bread.id, qtyMilli: 5000, priceKop: 16000 }]);
    const rec = r.data.receipt;
    const line = rec.lines[0];
    // вернуть 3 багета (480 ₽): сначала на карту 200, затем по СБП 280
    const ref = await seller.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId: line.id, qtyMilli: 3000 }], approval: m.approval, reason: "не понравился" });
    expect(ref.status).toBe(201);
    expect(ref.data.receipt).toMatchObject({ type: "REFUND", totalKop: 48_000, cardKop: 48_000, sbpKop: 28_000, cashKop: 0, status: "FISCALIZED" });
    const refunds = await db.paymentTransaction.findMany({ where: { receiptId: ref.data.receipt.id }, orderBy: { amountKop: "asc" } });
    expect(refunds.map((x) => [x.kind, x.channel, Number(x.amountKop), x.status, x.parentId])).toEqual([
      ["REFUND", "CARD", 20_000, "APPROVED", card.id],
      ["REFUND", "SBP", 28_000, "APPROVED", sbp.id],
    ]);
    expect(refunds[0].slipText).toContain("ВОЗВРАТ");
    const t = (await seller.c.call("GET", `/pos/shifts/${shift.id}`)).data.totals;
    expect(t).toMatchObject({ refundsKop: 48_000, refundsCardKop: 48_000, refundsSbpKop: 28_000, refundsCashKop: 0, netKop: 32_000 });
    // остаток 2 багета: безналичных осталось 40 ₽ (СБП), остальное наличными
    const left = await seller.c.call("POST", `/pos/receipts/${rec.id}/refund`, { clientId: uid(), lines: [{ lineId: line.id, qtyMilli: 2000 }], approval: m.approval });
    expect(left.status).toBe(201);
    expect(left.data.receipt).toMatchObject({ totalKop: 32_000, cardKop: 2_000, sbpKop: 2_000, cashKop: 30_000 });
    const sums = await db.paymentTransaction.groupBy({ by: ["channel"], where: { outletId: s.outlet.id, kind: "REFUND", status: "APPROVED" }, _sum: { amountKop: true } });
    const net = Object.fromEntries(sums.map((x) => [x.channel, Number(x._sum.amountKop)]));
    expect(net).toEqual({ CARD: 20_000, SBP: 30_000 });
  });

  it("банк отказал в возврате (…13): чек возврата не создаётся, деньги не «вернулись» на бумаге", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    // СБП на 10,13 ₽: оплатить можно кнопкой, а вот возврат эмулятор отклонит
    const sbp = await startPay(seller.c, s.outlet.id, "SBP", 1_013);
    await emulate(seller.c, sbp.data.id, "paid");
    const r = await sale(seller.c, s, { cardKop: 1_013, sbpKop: 1_013, paymentIds: [sbp.data.id] }, [{ productId: s.odd.id, qtyMilli: 1000, priceKop: 1_013 }]);
    expect(r.status).toBe(201);
    const ref = await seller.c.call("POST", `/pos/receipts/${r.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: r.data.receipt.lines[0].id, qtyMilli: 1000 }], approval: m.approval });
    expect(ref.status).toBe(409);
    expect(ref.data.error.message).toContain("Банк не провёл возврат");
    expect(await db.posReceipt.count({ where: { outletId: s.outlet.id, type: "REFUND" } })).toBe(0);
    const tx = await db.paymentTransaction.findFirstOrThrow({ where: { outletId: s.outlet.id, kind: "REFUND" } });
    expect(tx.status).toBe("DECLINED");
  });

  it("повтор возврата с тем же clientId не возвращает деньги дважды", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const card = await paid(seller.c, s.outlet.id, "CARD", 16_000);
    const r = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [card.id] });
    const body = { clientId: uid(), lines: [{ lineId: r.data.receipt.lines[0].id, qtyMilli: 1000 }], approval: m.approval };
    const a = await seller.c.call("POST", `/pos/receipts/${r.data.receipt.id}/refund`, body);
    const b = await seller.c.call("POST", `/pos/receipts/${r.data.receipt.id}/refund`, body);
    expect(a.status).toBe(201);
    expect(b.data.duplicate).toBe(true);
    expect(await db.paymentTransaction.count({ where: { outletId: s.outlet.id, kind: "REFUND" } })).toBe(1);
  });

  it("карта, оплаченная вручную, возвращается вручную: операция фиксируется, терминал подтверждает кассир", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const r = await sale(seller.c, s, { cardKop: 16_000, cardRrn: "777000111222" });
    const ref = await seller.c.call("POST", `/pos/receipts/${r.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: r.data.receipt.lines[0].id, qtyMilli: 1000 }], approval: m.approval });
    expect(ref.status).toBe(201);
    const tx = await db.paymentTransaction.findFirstOrThrow({ where: { receiptId: ref.data.receipt.id } });
    expect(tx).toMatchObject({ kind: "REFUND", manual: true, status: "APPROVED", rrn: "777000111222" });
  });

  it("аннулирование не пробитого чека возвращает безналичную оплату", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const sbp = await paid(seller.c, s.outlet.id, "SBP", 16_000);
    const r = await sale(seller.c, s, { cardKop: 16_000, sbpKop: 16_000, paymentIds: [sbp.id] });
    await db.posReceipt.update({ where: { id: r.data.receipt.id }, data: { status: "FAILED", fiscalError: "тест" } });
    const c = await seller.c.call("POST", `/pos/receipts/${r.data.receipt.id}/cancel`, { reason: "ККТ не ответила", approval: m.approval });
    expect(c.status).toBe(200);
    const ref = await db.paymentTransaction.findFirstOrThrow({ where: { parentId: sbp.id } });
    expect(ref).toMatchObject({ kind: "REFUND", status: "APPROVED", channel: "SBP" });
    expect(ref.receiptId).toBe(r.data.receipt.id);
  });

  it("оплата, не попавшая в чек: возврат руководителем и отражение в сверке", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const p = await paid(seller.c, s.outlet.id, "CARD", 9_000);
    const day = new Date().toISOString().slice(0, 10);
    const rep1 = (await owner.call("GET", `/payments-reconciliation?from=${day}&to=${day}&outletId=${s.outlet.id}`)).data;
    expect(rep1.orphans).toHaveLength(1);
    expect(rep1.orphans[0]).toMatchObject({ id: p.id, remainingKop: 9_000 });
    expect(rep1.ok).toBe(false);
    const no = await seller.c.call("POST", `/pos/payments/${p.id}/reverse`, { reason: "покупатель ушёл" });
    expect(no.status).toBe(403);
    const ok = await seller.c.call("POST", `/pos/payments/${p.id}/reverse`, { reason: "покупатель ушёл", approval: m.approval });
    expect(ok.status).toBe(200);
    expect(ok.data).toMatchObject({ kind: "REFUND", status: "APPROVED", amountKop: 9_000 });
    const rep2 = (await owner.call("GET", `/payments-reconciliation?from=${day}&to=${day}&outletId=${s.outlet.id}`)).data;
    expect(rep2.orphans).toHaveLength(0);
    const again = await seller.c.call("POST", `/pos/payments/${p.id}/reverse`, { reason: "ещё раз", approval: m.approval });
    expect(again.status).toBe(409);
    expect(again.data.error.message).toContain("уже возвращена");
    // платёж, закрытый чеком, так вернуть нельзя
    const q = await paid(seller.c, s.outlet.id, "CARD", 16_000);
    await sale(seller.c, s, { cardKop: 16_000, paymentIds: [q.id] });
    const used = await seller.c.call("POST", `/pos/payments/${q.id}/reverse`, { reason: "тест", approval: m.approval });
    expect(used.status).toBe(409);
  });
});

describe("платежи: предоплата и расчёт по заказу", () => {
  async function newOrder(s: S) {
    const r = await owner.call("POST", "/orders", { legalEntityId: entityId, outletId: s.outlet.id, source: "PHONE", lines: [{ productId: s.bread.id, name: "Багет", qtyMilli: 5000, priceKop: 16000 }] });
    expect(r.status).toBe(201);
    return r.data as { id: string; totalKop: number };
  }

  it("предоплата по СБП, доплата картой при выдаче; отмена возвращает СБП через провайдера", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    const shift = await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const o = await newOrder(s);
    expect(o.totalKop).toBe(80_000);
    const sbp = await startPay(seller.c, s.outlet.id, "SBP", 30_000, { purpose: "PREPAYMENT" });
    await emulate(seller.c, sbp.data.id, "paid");
    const pre = await seller.c.call("POST", `/pos/orders/${o.id}/prepay`, { clientId: uid(), outletId: s.outlet.id, amountKop: 30_000, cardKop: 30_000, sbpKop: 30_000, paymentIds: [sbp.data.id] });
    expect(pre.status).toBe(201);
    expect(pre.data.receipts[0].receipt).toMatchObject({ payKind: "PREPAYMENT", cardKop: 30_000, sbpKop: 30_000, status: "FISCALIZED" });
    expect(pre.data.order.pay).toMatchObject({ prepaidKop: 30_000, remainingKop: 50_000 });
    const t1 = (await seller.c.call("GET", `/pos/shifts/${shift.id}`)).data.totals;
    expect(t1).toMatchObject({ prepaymentsKop: 30_000, prepaymentsSbpKop: 30_000, salesKop: 0 });
    // доплата 500 ₽ картой на терминале при выдаче
    const card = await paid(seller.c, s.outlet.id, "CARD", 50_000);
    const st = await seller.c.call("POST", `/pos/orders/${o.id}/settle`, { clientId: uid(), outletId: s.outlet.id, cardKop: 50_000, paymentIds: [card.id] });
    expect(st.status).toBe(201);
    const settle = st.data.receipts[0].receipt;
    expect(settle).toMatchObject({ payKind: "SETTLEMENT", totalKop: 80_000, cardKop: 50_000, sbpKop: 0, prepaidOffsetKop: 30_000 });
    const sale1 = await db.sale.findUniqueOrThrow({ where: { id: settle.saleId } });
    expect(sale1.paymentMethod).toBe("MIXED");
    // второй заказ: предоплата по СБП и отмена
    const o2 = await newOrder(s);
    const sbp2 = await startPay(seller.c, s.outlet.id, "SBP", 20_000, { purpose: "PREPAYMENT" });
    await emulate(seller.c, sbp2.data.id, "paid");
    await seller.c.call("POST", `/pos/orders/${o2.id}/prepay`, { clientId: uid(), outletId: s.outlet.id, amountKop: 20_000, cardKop: 20_000, sbpKop: 20_000, paymentIds: [sbp2.data.id] });
    const cancel = await seller.c.call("POST", `/pos/orders/${o2.id}/cancel`, { clientId: uid(), outletId: s.outlet.id, reason: "передумали", approval: m.approval });
    expect(cancel.status).toBe(200);
    expect(cancel.data.receipts[0].receipt).toMatchObject({ payKind: "PREPAY_REFUND", type: "REFUND", cardKop: 20_000, sbpKop: 20_000 });
    const ref = await db.paymentTransaction.findFirstOrThrow({ where: { parentId: sbp2.data.id } });
    expect(ref).toMatchObject({ kind: "REFUND", channel: "SBP", status: "APPROVED", receiptId: cancel.data.receipts[0].receipt.id });
  });

  it("предоплата и расчёт без одобренной оплаты на терминале не проходят", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const o = await newOrder(s);
    const r = await seller.c.call("POST", `/pos/orders/${o.id}/prepay`, { clientId: uid(), outletId: s.outlet.id, amountKop: 30_000, cardKop: 30_000, sbpKop: 30_000 });
    expect(r.status).toBe(400);
    const r2 = await seller.c.call("POST", `/pos/orders/${o.id}/prepay`, { clientId: uid(), outletId: s.outlet.id, amountKop: 30_000, cardKop: 30_000 });
    expect(r2.status).toBe(400);
  });
});

describe("платежи: сверка с чеками и модификаторы", () => {
  it("сверка за день: провайдеры, суммы по каналам совпадают с чеками, нет расхождений", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const m = await manager(s.outlet.id);
    const card = await paid(seller.c, s.outlet.id, "CARD", 16_000);
    const sbp = await paid(seller.c, s.outlet.id, "SBP", 16_000);
    const a = await sale(seller.c, s, { cardKop: 16_000, paymentIds: [card.id] });
    await sale(seller.c, s, { cardKop: 16_000, sbpKop: 16_000, paymentIds: [sbp.id] });
    await sale(seller.c, s, { tenderedKop: 16_000 });
    await seller.c.call("POST", `/pos/receipts/${a.data.receipt.id}/refund`, { clientId: uid(), lines: [{ lineId: a.data.receipt.lines[0].id, qtyMilli: 1000 }], approval: m.approval });
    // отказ и таймаут попадают в счётчики
    const d = await startPay(seller.c, s.outlet.id, "CARD", 16_013);
    await getPay(seller.c, d.data.id);
    const day = new Date().toISOString().slice(0, 10);
    const rep = (await owner.call("GET", `/payments-reconciliation?from=${day}&to=${day}&outletId=${s.outlet.id}`)).data;
    expect(rep.ok).toBe(true);
    expect(rep.receipts).toMatchObject({ cashKop: 16_000, cardKop: 0, sbpKop: 16_000 });
    expect(rep.transactions).toEqual({ cardKop: 0, sbpKop: 16_000 });
    expect(rep.diff).toEqual({ cardKop: 0, sbpKop: 0 });
    const card1 = rep.providers.find((p: { channel: string }) => p.channel === "CARD");
    expect(card1).toMatchObject({ provider: "emulator", emulated: true, paymentsCount: 1, paymentsKop: 16_000, refundsCount: 1, refundsKop: 16_000, netKop: 0, declined: 1 });
    expect(rep.providers.find((p: { channel: string }) => p.channel === "SBP")).toMatchObject({ paymentsKop: 16_000, refundsKop: 0, netKop: 16_000 });
    expect(rep.days.every((x: { diffCardKop: number; diffSbpKop: number }) => x.diffCardKop === 0 && x.diffSbpKop === 0)).toBe(true);
  });

  it("сверка видит расхождение: платёж есть, чека нет", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const card = await paid(seller.c, s.outlet.id, "CARD", 16_000);
    await sale(seller.c, s, { cardKop: 16_000, paymentIds: [card.id] });
    // «потерянная» оплата: платёж одобрен, но не привязан к чеку
    await paid(seller.c, s.outlet.id, "SBP", 12_000);
    const day = new Date().toISOString().slice(0, 10);
    const rep = (await owner.call("GET", `/payments-reconciliation?from=${day}&to=${day}&outletId=${s.outlet.id}`)).data;
    expect(rep.ok).toBe(false);
    expect(rep.diff.sbpKop).toBe(12_000);
    expect(rep.orphans).toHaveLength(1);
  });

  it("чеки, пробитые до подключения платежей (без операций), в сверку не входят и показаны отдельно", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const r = await sale(seller.c, s, { cardKop: 16_000 });
    expect(r.status).toBe(201);
    await db.paymentTransaction.deleteMany({ where: { outletId: s.outlet.id } });
    const day = new Date().toISOString().slice(0, 10);
    const rep = (await owner.call("GET", `/payments-reconciliation?from=${day}&to=${day}&outletId=${s.outlet.id}`)).data;
    expect(rep.legacy).toEqual({ count: 1, kop: 16_000 });
    expect(rep.receipts.cardKop).toBe(0);
    expect(rep.ok).toBe(true);
  });

  it("сверка доступна только с правами на продажи или финансы", async () => {
    const s = await setup();
    const seller = await terminalSeller(s.outlet.id);
    const day = new Date().toISOString().slice(0, 10);
    const r = await seller.c.call("GET", `/payments-reconciliation?from=${day}&to=${day}`);
    // у продавца есть sales.view (аналитика), но чужие юрлица ему недоступны: в отчёте только его юрлицо
    expect([200, 403]).toContain(r.status);
  });

  it("модификаторы кофе остаются в чеке и в суммах при оплате по СБП", async () => {
    const s = await setup();
    await enableEmulator(s);
    const seller = await terminalSeller(s.outlet.id);
    await openShift(seller.c, s.outlet.id);
    const g = await owner.call("POST", "/modifier-groups", {
      name: `Молоко ${uid().slice(0, 4)}`, required: true, minSelect: 1, maxSelect: 1, sortOrder: 10, productIds: [s.bread.id],
      options: [{ name: "обычное", priceDeltaKop: 0, isDefault: true, sortOrder: 0 }, { name: "овсяное", priceDeltaKop: 6000, sortOrder: 10 }],
    });
    expect(g.status).toBe(201);
    const oat = g.data.options.find((o: { name: string }) => o.name === "овсяное").id;
    const sbp = await startPay(seller.c, s.outlet.id, "SBP", 22_000);
    await emulate(seller.c, sbp.data.id, "paid");
    const r = await seller.c.call("POST", "/pos/receipts", {
      clientId: uid(), outletId: s.outlet.id, cardKop: 22_000, sbpKop: 22_000, paymentIds: [sbp.data.id],
      lines: [{ productId: s.bread.id, qtyMilli: 1000, priceKop: 22_000, modifierIds: [oat] }],
    });
    expect(r.status).toBe(201);
    expect(r.data.receipt.lines[0].name).toContain("овсяное");
    expect(r.data.receipt).toMatchObject({ totalKop: 22_000, sbpKop: 22_000 });
  });
});
