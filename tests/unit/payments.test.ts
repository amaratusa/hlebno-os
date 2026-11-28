import { describe, expect, it } from "vitest";
import { paymentMethodOf, refundChannels, shiftTotals, splitPayment } from "@/lib/pos/calc";
import { effectiveChannel, emulatorOutcome, emulatorSbpLink, fmtCountdown, maskPan, PROVIDERS, PROVIDER_BY_ID, providersFor, secondsLeft } from "@/lib/pos/payments";
import { decryptSecrets, encryptSecrets } from "@/server/payments/secrets";
import { EmulatorProvider } from "@/server/payments/emulator";
import { parseDisplayMsg } from "@/lib/pos/display";
import { assertGuestAllowed } from "@/server/demo";
import type { AuthCtx } from "@/server/auth/context";
import { getAdapter } from "@/server/payments/registry";
import { NotConnectedError, type TxSnapshot } from "@/server/payments/types";

const snap = (over: Partial<TxSnapshot> = {}): TxSnapshot => ({
  id: "cmx0abcdefgh1234", channel: "CARD", kind: "PAYMENT", amountKop: 16_000, createdAt: new Date("2026-11-28T10:00:00Z"), expiresAt: null, providerTxId: null, raw: {}, ...over,
});

describe("оплата: СБП внутри безналичных", () => {
  it("splitPayment: СБП входит в карту, не больше безналичной части", () => {
    expect(splitPayment(80_000, { cardKop: 50_000, sbpKop: 30_000, tenderedKop: 30_000 })).toMatchObject({ cashKop: 30_000, cardKop: 50_000, sbpKop: 30_000, method: "MIXED" });
    expect(splitPayment(16_000, { cardKop: 16_000, sbpKop: 16_000, tenderedKop: 0 })).toMatchObject({ cashKop: 0, sbpKop: 16_000, method: "SBP" });
    expect(splitPayment(16_000, { cardKop: 16_000, tenderedKop: 0 })).toMatchObject({ sbpKop: 0, method: "CARD" });
    expect(() => splitPayment(16_000, { cardKop: 5_000, sbpKop: 6_000, tenderedKop: 0 })).toThrow();
    expect(() => splitPayment(16_000, { cardKop: 17_000, tenderedKop: 0 })).toThrow("Безналичными нельзя оплатить больше суммы чека");
  });

  it("способ оплаты продажи: карта и СБП вместе — смешанная, одна карта — карта", () => {
    expect(paymentMethodOf({ cashKop: 0, cardKop: 10_000, sbpKop: 0 })).toBe("CARD");
    expect(paymentMethodOf({ cashKop: 0, cardKop: 10_000, sbpKop: 10_000 })).toBe("SBP");
    expect(paymentMethodOf({ cashKop: 0, cardKop: 10_000, sbpKop: 4_000 })).toBe("MIXED");
    expect(paymentMethodOf({ cashKop: 100, cardKop: 10_000, sbpKop: 10_000 })).toBe("MIXED");
    expect(paymentMethodOf({ cashKop: 5_000, cardKop: 0, sbpKop: 0 })).toBe("CASH");
  });

  it("возврат по каналам: карта, затем СБП, затем наличные; учитывает уже возвращённое", () => {
    const orig = { cashKop: 30_000, cardKop: 50_000, sbpKop: 30_000 };
    expect(refundChannels(48_000, orig)).toEqual({ cardKop: 20_000, sbpKop: 28_000, cashKop: 0 });
    expect(refundChannels(32_000, orig, { cardKop: 48_000, sbpKop: 28_000 })).toEqual({ cardKop: 0, sbpKop: 2_000, cashKop: 30_000 });
    expect(refundChannels(10_000, { cashKop: 10_000, cardKop: 0, sbpKop: 0 })).toEqual({ cardKop: 0, sbpKop: 0, cashKop: 10_000 });
  });

  it("итоги смены делят безналичные на карту и СБП, включая предоплаты", () => {
    const t = shiftTotals(100_000, [
      { type: "SALE", status: "FISCALIZED", totalKop: 80_000, cashKop: 30_000, cardKop: 50_000, sbpKop: 30_000, discountKop: 0 },
      { type: "SALE", status: "FISCALIZED", totalKop: 16_000, cashKop: 16_000, cardKop: 0, sbpKop: 0, discountKop: 0 },
      { type: "REFUND", status: "FISCALIZED", totalKop: 48_000, cashKop: 0, cardKop: 48_000, sbpKop: 28_000, discountKop: 0 },
      { type: "SALE", status: "FISCALIZED", payKind: "PREPAYMENT", totalKop: 20_000, cashKop: 0, cardKop: 20_000, sbpKop: 20_000, discountKop: 0 },
    ] as never, []);
    expect(t).toMatchObject({ salesKop: 96_000, salesCardKop: 50_000, salesSbpKop: 30_000, refundsCardKop: 48_000, refundsSbpKop: 28_000, prepaymentsSbpKop: 20_000, netKop: 48_000 });
  });
});

describe("каталог провайдеров", () => {
  it("эмулятор и ручной режим реализованы, банки — только заготовки без «подключено»", () => {
    expect(PROVIDER_BY_ID.get("emulator")).toMatchObject({ kind: "emulator", implemented: true });
    expect(PROVIDER_BY_ID.get("manual")).toMatchObject({ kind: "manual" });
    const skeletons = PROVIDERS.filter((p) => p.kind === "skeleton");
    expect(skeletons.length).toBeGreaterThanOrEqual(6);
    for (const p of skeletons) {
      expect(p.implemented).toBe(false);
      expect(p.fields.length).toBeGreaterThan(0);
      expect(p.summary.length).toBeGreaterThan(10);
      for (const f of p.fields) expect(typeof f.verified).toBe("boolean");
    }
    // пароли, токены и ключи помечены секретами
    for (const p of PROVIDERS) for (const f of p.fields) if (/password|token|secret|key/i.test(f.key) && !/terminalKey|account/i.test(f.key)) expect(f.secret, `${p.id}.${f.key}`).toBe(true);
  });

  it("у каждого канала есть провайдеры: карта и СБП", () => {
    expect(providersFor("CARD").map((p) => p.id)).toEqual(expect.arrayContaining(["manual", "emulator", "sber-smartpos", "inpas-dc"]));
    expect(providersFor("SBP").map((p) => p.id)).toEqual(expect.arrayContaining(["emulator", "tbank-sbp", "tochka-sbp", "alfa-sbp"]));
  });

  it("effectiveChannel: заготовка на кассе — «не подключено», карта остаётся ручной, СБП недоступен", () => {
    expect(effectiveChannel("CARD", "emulator")).toMatchObject({ mode: "provider", emulated: true, notConnected: false });
    expect(effectiveChannel("CARD", "sber-smartpos")).toMatchObject({ mode: "manual", notConnected: true });
    expect(effectiveChannel("CARD", undefined)).toMatchObject({ mode: "manual", notConnected: false });
    expect(effectiveChannel("SBP", "tbank-sbp")).toMatchObject({ mode: "none", notConnected: true });
    expect(effectiveChannel("SBP", "none")).toMatchObject({ mode: "none", notConnected: false });
    expect(effectiveChannel("SBP", "emulator")).toMatchObject({ mode: "provider" });
  });
});

describe("эмулятор и вспомогательные функции", () => {
  it("исход по копейкам: …13 отказ, …14 нет ответа, иначе одобрено", () => {
    expect(emulatorOutcome(16_013)).toBe("decline");
    expect(emulatorOutcome(16_014)).toBe("timeout");
    expect(emulatorOutcome(16_000)).toBe("approve");
  });

  it("карта: одобрение с RRN, кодом, маской и подписанным слипом; отказ без кода авторизации", async () => {
    const emu = new EmulatorProvider({ config: { cardDelaySec: "0" }, secrets: {} }, () => new Date("2026-11-28T10:00:05Z"));
    const ok = await emu.status(snap());
    expect(ok).toMatchObject({ status: "APPROVED", cardBrand: "Эмулятор" });
    expect(ok.rrn).toMatch(/^\d{12}$/);
    expect(ok.maskedPan).toBe("555555******4444");
    expect(ok.slipText).toContain("ЭМУЛЯТОР");
    const declined = await emu.status(snap({ amountKop: 16_013 }));
    expect(declined.status).toBe("DECLINED");
    expect(declined.authCode).toBeUndefined();
    expect((await emu.status(snap({ amountKop: 16_014 }))).status).toBe("PENDING");
  });

  it("задержка терминала: до истечения — ожидание", async () => {
    const emu = new EmulatorProvider({ config: { cardDelaySec: "5" }, secrets: {} }, () => new Date("2026-11-28T10:00:02Z"));
    expect((await emu.status(snap())).status).toBe("PENDING");
  });

  it("СБП: QR с суммой, оплата только по решению; возврат отклоняется на …13", async () => {
    const emu = new EmulatorProvider({ config: {}, secrets: {} }, () => new Date("2026-11-28T10:30:00Z"));
    const s = await emu.start(snap({ channel: "SBP" }));
    expect(s.qrPayload).toBe(emulatorSbpLink("cmx0abcdefgh1234", 16_000));
    expect(s.qrPayload).toContain("sum=160.00");
    expect((await emu.status(snap({ channel: "SBP" }))).status).toBe("PENDING");
    expect((await emu.status(snap({ channel: "SBP", raw: { emulator: { decision: "paid" } } }))).status).toBe("APPROVED");
    const parent = { id: "p", providerTxId: "EMU-1", rrn: "123456789012", amountKop: 1_013, channel: "SBP" as const, raw: {} };
    expect((await emu.refund(snap({ kind: "REFUND", channel: "SBP", amountKop: 1_013, parent }))).status).toBe("DECLINED");
    expect((await emu.refund(snap({ kind: "REFUND", channel: "SBP", amountKop: 1_000, parent }))).status).toBe("APPROVED");
  });

  it("заготовка банка: любая операция — NotConnectedError, проверка связи — «не подключено» и список пустых полей", async () => {
    const a = getAdapter("tbank-sbp", { config: {}, secrets: {} })!;
    await expect(a.start(snap({ channel: "SBP" }))).rejects.toBeInstanceOf(NotConnectedError);
    await expect(a.refund(snap({ channel: "SBP", kind: "REFUND" }))).rejects.toBeInstanceOf(NotConnectedError);
    const t = await a.test();
    expect(t.ok).toBe(false);
    expect(t.message).toContain("Не подключено");
    const full = getAdapter("tbank-sbp", { config: Object.fromEntries(PROVIDER_BY_ID.get("tbank-sbp")!.fields.filter((f) => !f.secret).map((f) => [f.key, "x"])), secrets: Object.fromEntries(PROVIDER_BY_ID.get("tbank-sbp")!.fields.filter((f) => f.secret).map((f) => [f.key, "x"])) })!;
    const t2 = await full.test();
    expect(t2.ok).toBe(false);
    expect(t2.message).toContain("драйвер");
    expect(getAdapter("manual", { config: {}, secrets: {} })).toBeNull();
  });

  it("маска PAN, таймер и обратный отсчёт", () => {
    expect(maskPan("5555 5500 0000 4444")).toBe("555555******4444");
    expect(maskPan("123")).toBe("****");
    const now = Date.parse("2026-11-28T10:00:00Z");
    expect(secondsLeft("2026-11-28T10:04:59Z", now)).toBe(299);
    expect(secondsLeft("2026-11-28T09:59:00Z", now)).toBe(0);
    expect(secondsLeft(null, now)).toBeNull();
    expect(fmtCountdown(299)).toBe("4:59");
    expect(fmtCountdown(5)).toBe("0:05");
  });
});

describe("секреты провайдеров", () => {
  it("шифрование туда-обратно; в шифртексте нет значения; подмена данных не расшифровывается", () => {
    const enc = encryptSecrets({ "tbank-sbp": { password: "p@ss-Секрет-123" } })!;
    expect(enc.startsWith("v1.")).toBe(true);
    expect(enc).not.toContain("p@ss");
    expect(decryptSecrets(enc)).toEqual({ "tbank-sbp": { password: "p@ss-Секрет-123" } });
    const parts = enc.split(".");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(decryptSecrets(parts.join("."))).toEqual({});
    expect(decryptSecrets(null)).toEqual({});
    expect(decryptSecrets("мусор")).toEqual({});
    expect(encryptSecrets({})).toBeNull();
  });
});

describe("экран покупателя и демо-гость", () => {
  it("экран принимает электронную оплату: QR СБП, ожидание карты, итог", () => {
    const base = { type: "paying", lines: [{ name: "Багет", qty: "1", amountKop: 16_000 }], totalKop: 16_000 };
    const qr = { channel: "SBP", state: "waiting", amountKop: 16_000, qr: "hlebno-emulator://sbp/x?sum=160.00", emulated: true, expiresAt: "2026-11-28T10:05:00Z", message: null };
    expect(parseDisplayMsg({ ...base, method: "sbp", pay: qr })).toMatchObject({ type: "paying", pay: { channel: "SBP", state: "waiting", emulated: true } });
    expect(parseDisplayMsg({ ...base, pay: { ...qr, channel: "CARD", state: "approved", qr: null } })).not.toBeNull();
    expect(parseDisplayMsg({ ...base, pay: { ...qr, state: "bogus" } })).toBeNull();
    expect(parseDisplayMsg(base)).not.toBeNull();
  });

  it("гость демо не может менять платёжные настройки, но проверка связи и платежи доступны", () => {
    process.env.DEMO_MODE = "1";
    process.env.DEMO_GUEST_EMAIL = "guest@x.local";
    const g = { user: { email: "guest@x.local" } } as unknown as AuthCtx;
    try {
      expect(() => assertGuestAllowed(g, "PATCH", "/pos/payment-settings")).toThrow();
      expect(() => assertGuestAllowed(g, "POST", "/pos/payment-settings/test")).not.toThrow();
      expect(() => assertGuestAllowed(g, "POST", "/pos/payments")).not.toThrow();
    } finally { delete process.env.DEMO_MODE; delete process.env.DEMO_GUEST_EMAIL; }
  });
});
