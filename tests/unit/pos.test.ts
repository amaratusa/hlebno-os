import { describe, expect, it } from "vitest";
import { allocate, eanValid, normalizeContact, parseWeightBarcode, priceCart, refundSplit, shiftExpired, shiftTotals, splitPayment } from "@/lib/pos/calc";
import { AtolWebServerAdapter, buildAtolRequest, DEFAULT_ATOL_SETTINGS, EmulatorAdapter, FiscalError, parseAtolResponse, receiptQrString, type FiscalTask } from "@/lib/pos/fiscal";
import { OfflineQueue, type QueueStorage } from "@/lib/pos/offline-queue";

describe("кассовая арифметика", () => {
  it("скидка распределяется по строкам без потери копеек", () => {
    const t = priceCart([
      { productId: "a", name: "A", priceKop: 333, qtyMilli: 1000 },
      { productId: "b", name: "B", priceKop: 333, qtyMilli: 1000 },
      { productId: "c", name: "C", priceKop: 334, qtyMilli: 1000 },
    ], { kop: 100 });
    expect(t.subtotalKop).toBe(1000);
    expect(t.lines.reduce((a, l) => a + l.discountKop, 0)).toBe(100);
    expect(t.totalKop).toBe(900);
    expect(allocate(10, [1, 1, 1])).toEqual([4, 3, 3]);
  });

  it("весовой товар: цена за кг × граммы с округлением", () => {
    const t = priceCart([{ productId: "c", name: "Сыр", priceKop: 129990, qtyMilli: 237 }], { percentBp: 1000 });
    expect(t.subtotalKop).toBe(30808);
    expect(t.discountKop).toBe(3081);
    expect(t.totalKop).toBe(27727);
  });

  it("оплата: сдача, карта, смешанная, нехватка", () => {
    expect(splitPayment(62000, { cardKop: 0, tenderedKop: 100000 })).toMatchObject({ cashKop: 62000, changeKop: 38000, method: "CASH" });
    expect(splitPayment(62000, { cardKop: 62000, tenderedKop: 0 })).toMatchObject({ cashKop: 0, changeKop: 0, method: "CARD" });
    expect(splitPayment(62000, { cardKop: 40000, tenderedKop: 25000 })).toMatchObject({ cashKop: 22000, changeKop: 3000, method: "MIXED" });
    expect(() => splitPayment(62000, { cardKop: 0, tenderedKop: 50000 })).toThrow(/Не хватает/);
    expect(() => splitPayment(62000, { cardKop: 70000, tenderedKop: 0 })).toThrow(/больше суммы/);
  });

  it("возврат сначала на карту, затем наличными", () => {
    expect(refundSplit(16000, { cardKop: 20000, cashKop: 12000 })).toEqual({ cardKop: 16000, cashKop: 0 });
    expect(refundSplit(16000, { cardKop: 20000, cashKop: 12000 }, 16000)).toEqual({ cardKop: 4000, cashKop: 12000 });
  });

  it("итоги смены: аннулированные не считаются, наличные в ящике", () => {
    const t = shiftTotals(300000, [
      { type: "SALE", status: "FISCALIZED", totalKop: 32000, cashKop: 32000, cardKop: 0, discountKop: 0 },
      { type: "SALE", status: "FISCALIZED", totalKop: 30000, cashKop: 0, cardKop: 30000, discountKop: 1000 },
      { type: "SALE", status: "CANCELLED", totalKop: 99999, cashKop: 99999, cardKop: 0, discountKop: 0 },
      { type: "REFUND", status: "PENDING", totalKop: 16000, cashKop: 16000, cardKop: 0, discountKop: 0 },
    ], [{ type: "CASH_IN", amountKop: 100000 }, { type: "CASH_OUT", amountKop: 200000 }]);
    expect(t).toMatchObject({ salesCount: 2, salesKop: 62000, refundsKop: 16000, netKop: 46000, expectedCashKop: 216000, pendingCount: 1, cancelledCount: 1, discountKop: 1000, averageKop: 31000 });
  });

  it("весовые штрихкоды, EAN и контакт для электронного чека", () => {
    expect(eanValid("4600000000008")).toBe(true);
    expect(eanValid("4600000000009")).toBe(false);
    const code = "2200123" + "00456";
    const digits = code.split("").map(Number).reverse();
    const check = (10 - (digits.reduce((a, d, i) => a + d * (i % 2 === 0 ? 3 : 1), 0) % 10)) % 10;
    expect(parseWeightBarcode(code + check)).toEqual({ productCode: "2200123", grams: 456 });
    expect(parseWeightBarcode("4600000000008")).toBeNull();
    expect(normalizeContact("8 (921) 000-11-22")).toBe("+79210001122");
    expect(normalizeContact("Anna@Mail.RU")).toBe("anna@mail.ru");
    expect(normalizeContact("12345")).toBeNull();
    expect(shiftExpired(new Date(Date.now() - 25 * 3600_000))).toBe(true);
    expect(shiftExpired(new Date(Date.now() - 3600_000))).toBe(false);
  });
});

const sell: FiscalTask = {
  id: "t-1", kind: "sell", operator: { name: "Анна Смирнова" },
  receipt: {
    lines: [{ name: "Багет", priceKop: 16000, qtyMilli: 2000, amountKop: 30000, isWeighted: false }, { name: "Сыр", priceKop: 120000, qtyMilli: 250, amountKop: 30000, isWeighted: true }],
    totalKop: 60000, cashKop: 40000, cardKop: 20000, tenderedKop: 50000, customerContact: "+79210001122",
  },
};

describe("задания АТОЛ", () => {
  it("чек продажи: позиции в рублях, вес в кг, оплата наличными с суммой от покупателя и картой", () => {
    const r = buildAtolRequest(sell, { ...DEFAULT_ATOL_SETTINGS, operatorInn: "780000000000" });
    expect(r).toMatchObject({
      type: "sell", taxationType: "usnIncome", operator: { name: "Анна Смирнова", vatin: "780000000000" }, total: 600, clientInfo: { emailOrPhone: "+79210001122" },
      payments: [{ type: "cash", sum: 500 }, { type: "electronically", sum: 200 }],
    });
    const items = r.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ type: "position", price: 160, quantity: 2, amount: 300, tax: { type: "none" }, measurementUnit: "piece", paymentMethod: "fullPayment", paymentObject: "commodity" });
    expect(items[1]).toMatchObject({ quantity: 0.25, measurementUnit: "kilogram" });
    expect(buildAtolRequest({ ...sell, kind: "sellReturn" }, DEFAULT_ATOL_SETTINGS).type).toBe("sellReturn");
    expect(buildAtolRequest({ id: "x", kind: "cashOut", operator: { name: "А" }, amountKop: 150050 }, DEFAULT_ATOL_SETTINGS)).toEqual({ type: "cashOut", operator: { name: "А" }, cashSum: 1500.5 });
    expect(buildAtolRequest({ id: "x", kind: "closeShift", operator: { name: "А" } }, DEFAULT_ATOL_SETTINGS).type).toBe("closeShift");
  });

  it("разбор ответа веб-сервера: готово, в работе, ошибка", () => {
    expect(parseAtolResponse({ results: [{ status: "inProgress" }] })).toBeNull();
    const ok = parseAtolResponse({ results: [{ status: "ready", result: { fiscalParams: { fiscalDocumentNumber: 70, fiscalDocumentSign: "0059975976", fiscalReceiptNumber: 2, fnNumber: "7281440501183115", shiftNumber: 5, fiscalDocumentDateTime: "2026-11-27T13:21:00+03:00" } } }] });
    expect(ok).toMatchObject({ docNumber: 70, sign: "0059975976", receiptNumber: 2, shiftNumber: 5, emulated: false });
    expect(() => parseAtolResponse({ results: [{ status: "error", errorCode: 44, errorDescription: "Нет бумаги" }] })).toThrow("Нет бумаги");
  });

  it("HTTP-адаптер: ставит задание с uuid и опрашивает результат", async () => {
    const calls: string[] = [];
    let polls = 0;
    const fake: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body.uuid).toBe("t-1");
        expect(body.request[0].type).toBe("sell");
        return new Response(null, { status: 201 });
      }
      polls++;
      return Response.json(polls < 2 ? { results: [{ status: "wait" }] } : { results: [{ status: "ready", result: { fiscalParams: { fiscalDocumentNumber: 11, fiscalDocumentSign: "123" } } }] });
    };
    const a = new AtolWebServerAdapter({ ...DEFAULT_ATOL_SETTINGS, baseUrl: "http://kassa.local:16732/" }, fake, "browser", 1);
    const res = await a.execute(sell);
    expect(res.docNumber).toBe(11);
    expect(calls[0]).toBe("POST http://kassa.local:16732/api/v2/requests");
    expect(calls[1]).toBe("GET http://kassa.local:16732/api/v2/requests/t-1");
    const down = new AtolWebServerAdapter(DEFAULT_ATOL_SETTINGS, async () => { throw new TypeError("fetch failed"); }, "browser", 1);
    await expect(down.execute(sell)).rejects.toBeInstanceOf(FiscalError);
  });

  it("эмулятор: растущие номера ФД, фиктивный ФН, QR-строка чека", async () => {
    const e = new EmulatorAdapter({ shiftNumber: () => 3, now: () => new Date("2026-11-27T11:05:00Z") });
    const a = await e.execute(sell);
    const b = await e.execute({ ...sell, id: "t-2" });
    expect(b.docNumber).toBe(a.docNumber! + 1);
    expect(a).toMatchObject({ emulated: true, shiftNumber: 3, receiptNumber: 1 });
    expect(receiptQrString({ at: a.at!, totalKop: 60000, fnNumber: a.fnNumber!, docNumber: a.docNumber!, sign: a.sign! })).toBe(`t=20261127T1405&s=600.00&fn=${a.fnNumber}&i=1&fp=${a.sign}&n=1`);
    const failing = new EmulatorAdapter({ fail: () => "Нет бумаги" });
    await expect(failing.execute(sell)).rejects.toThrow("Нет бумаги");
  });
});

describe("офлайн-очередь чеков", () => {
  function memory(): QueueStorage {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  }

  it("хранит чеки, отправляет по порядку, сетевые ошибки оставляют чек в очереди", async () => {
    const q = new OfflineQueue(memory(), "test");
    q.add({ clientId: "a", payload: { n: 1 } });
    q.add({ clientId: "b", payload: { n: 2 } });
    q.add({ clientId: "a", payload: { n: 1 } });
    expect(q.list()).toHaveLength(2);
    let online = false;
    const sent: string[] = [];
    const send = async (it: { clientId: string }) => {
      if (!online) throw new TypeError("Failed to fetch");
      sent.push(it.clientId);
      return "sent" as const;
    };
    expect(await q.flush(send)).toEqual({ sent: 0, failed: 0, left: 2 });
    expect(q.list()[0].attempts).toBe(1);
    online = true;
    expect(await q.flush(send)).toEqual({ sent: 2, failed: 0, left: 0 });
    expect(sent).toEqual(["a", "b"]);
  });

  it("отказ сервера (4xx) помечает чек ошибкой, не блокируя остальные", async () => {
    const q = new OfflineQueue(memory(), "test");
    q.add({ clientId: "bad", payload: {} });
    q.add({ clientId: "ok", payload: {} });
    const r = await q.flush(async (it) => (it.clientId === "bad" ? { rejected: "Цена изменилась" } : "sent"));
    expect(r).toEqual({ sent: 1, failed: 1, left: 1 });
    expect(q.list()[0]).toMatchObject({ clientId: "bad", lastError: "Цена изменилась", rejected: true });
  });
});
