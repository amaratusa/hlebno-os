import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KeyStore, type Crypter } from "../src/main/keystore";
import { checkKey, checkServer, exchangeCode, type Fetch } from "../src/main/server";

const reply = (status: number, body: unknown): Fetch => async () => ({ status, json: async () => body });
const down: Fetch = async () => { throw new Error("ENOTFOUND"); };
const fake: Crypter = { available: () => true, encrypt: (s) => Buffer.from([...Buffer.from(s)].reverse()), decrypt: (b) => Buffer.from([...b].reverse()).toString() };
const tmp = () => join(mkdtempSync(join(tmpdir(), "kassa-key-")), "terminal-key.json");

describe("проверка адреса сервера", () => {
  it("настоящий ХЛЕБНО OS проходит", async () => expect(await checkServer(reply(200, { terminal: null, cashiers: [] }), "https://x.example")).toEqual({ ok: true }));
  it("опечатка в адресе (нет ответа) ловится и показывает адрес", async () => {
    const r = await checkServer(down, "https://hlebno-demo.vercel.appl");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("hlebno-demo.vercel.appl");
  });
  it("чужой сайт не принимается", async () => {
    expect((await checkServer(reply(200, { hello: 1 }), "https://x.example")).ok).toBe(false);
    expect((await checkServer(reply(404, {}), "https://x.example")).ok).toBe(false);
  });
});

describe("обмен кода", () => {
  it("успех: возвращает ключ и название", async () => {
    let sent = "";
    const f: Fetch = async (_u, init) => { sent = init?.body ?? ""; return { status: 201, json: async () => ({ terminalKey: "K".repeat(40), terminal: { name: "Касса 1", outletName: "Точка" } }) }; };
    const r = await exchangeCode(f, "https://x.example", "123 456", "ПК");
    expect(r).toMatchObject({ ok: true, terminalName: "Касса 1", outletName: "Точка" });
    expect(JSON.parse(sent).code).toBe("123456"); // пробелы убраны
  });
  it("не 6 цифр — на сервер не ходим", async () => {
    let calls = 0;
    const f: Fetch = async () => { calls++; return { status: 201, json: async () => ({}) }; };
    for (const c of ["12345", "abcdef", ""]) expect((await exchangeCode(f, "https://x.example", c, "ПК")).ok).toBe(false);
    expect(calls).toBe(0);
  });
  it("ошибки сервера: сообщение из ответа; нет связи — отдельно", async () => {
    const r = await exchangeCode(reply(400, { error: { message: "Неверный или просроченный код" } }), "https://x.example", "111111", "ПК");
    expect(r).toEqual({ ok: false, error: "Неверный или просроченный код" });
    const n = await exchangeCode(down, "https://x.example", "111111", "ПК");
    expect(n.ok === false && n.network).toBe(true);
    const l = await exchangeCode(reply(429, { error: { message: "Слишком много попыток ввода кода. Повторите через 5 мин" } }), "https://x.example", "111111", "ПК");
    expect(l.ok === false && l.error).toContain("Слишком много");
  });
});

describe("состояние ключа кассы", () => {
  it("жива / отключена / неизвестно", async () => {
    expect(await checkKey(reply(200, { terminal: { id: "t" } }), "https://x")).toBe("valid");
    expect(await checkKey(reply(200, { terminal: null }), "https://x")).toBe("revoked");
    expect(await checkKey(reply(503, {}), "https://x")).toBe("unknown");
    expect(await checkKey(down, "https://x")).toBe("unknown");
  });
});

describe("хранилище ключа", () => {
  it("шифрует, читает, стирает", () => {
    const f = tmp(); const ks = new KeyStore(f, fake);
    ks.save("секретный-ключ-кассы");
    expect(readFileSync(f, "utf8")).not.toContain("секретный-ключ-кассы");
    expect(ks.encrypted()).toBe(true);
    expect(new KeyStore(f, fake).load()).toBe("секретный-ключ-кассы");
    ks.clear();
    expect(ks.load()).toBeNull();
  });
  it("без системного шифрования: файл 0600 и честная пометка", () => {
    const f = tmp(); const ks = new KeyStore(f, { ...fake, available: () => false });
    ks.save("abc-key");
    expect(ks.encrypted()).toBe(false);
    expect(ks.load()).toBe("abc-key");
    if (process.platform !== "win32") expect(statSync(f).mode & 0o777).toBe(0o600);
  });
  it("повреждённый файл — как будто ключа нет", () => {
    const f = tmp(); const ks = new KeyStore(f, fake);
    ks.save("k"); writeFileSync(f, "{{{");
    expect(ks.load()).toBeNull();
  });
});
