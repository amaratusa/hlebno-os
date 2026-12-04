import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OfflineQueue } from "@os/lib/pos/offline-queue";
import { Journal } from "../src/main/journal";
import { classifyResponse, flushJournal, queueCounts, statusText } from "../src/main/sync";
import { checkPin, hashPin, normalizeServerUrl } from "../src/main/config";

const tmp = () => join(mkdtempSync(join(tmpdir(), "kassa-")), "queue-journal.json");

const testKey = randomBytes(32);
const testCrypter = {
  available: () => true,
  encrypt(text: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", testKey, nonce);
    const bytes = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
  },
  decrypt(raw: Buffer) {
    const cipher = createDecipheriv("aes-256-gcm", testKey, raw.subarray(0, 12));
    cipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString("utf8");
  },
};
const secureJournal = (file: string) => new Journal(file, testCrypter);

/** Сервер как у ОС: чек принимается идемпотентно по clientId. */
function fakeServer() {
  const receipts = new Map<string, unknown>();
  let down = false;
  const send = async (payload: unknown) => {
    if (down) throw new Error("network");
    const p = payload as { clientId: string; bad?: boolean };
    if (p.bad) return classifyResponse(400, "Нет такого товара");
    if (!receipts.has(p.clientId)) receipts.set(p.clientId, p);
    return classifyResponse(201, "");
  };
  return { receipts, send, setDown: (v: boolean) => { down = v; } };
}

describe("журнал на диске", () => {
  it("переживает перезапуск программы", () => {
    const f = tmp();
    const q1 = new OfflineQueue(secureJournal(f), "o1");
    q1.add({ clientId: "a", payload: { clientId: "a" } });
    q1.add({ clientId: "b", payload: { clientId: "b" } });
    const q2 = new OfflineQueue(secureJournal(f), "o1");
    expect(q2.list().map((x) => x.clientId)).toEqual(["a", "b"]);
  });
  it("повреждённый файл не теряет чеки: читается резервная копия", () => {
    const f = tmp();
    const j = secureJournal(f);
    const q = new OfflineQueue(j, "o1");
    q.add({ clientId: "a", payload: { clientId: "a" } });
    q.add({ clientId: "b", payload: { clientId: "b" } });
    writeFileSync(f, "{обрыв записи");
    const list = new OfflineQueue(secureJournal(f), "o1").list();
    expect(list.map((x) => x.clientId)).toEqual(["a", "b"]);
  });
  it("основной файл и резерв не содержат открытых данных", () => {
    const file = tmp();
    const q = new OfflineQueue(secureJournal(file), "o1");
    q.add({ clientId: "demo-01", payload: { customerContact: "synthetic@example.invalid", cardRrn: "demo-reference" } });
    for (const path of [file, file + ".bak"]) {
      const raw = readFileSync(path, "utf8");
      expect(JSON.parse(raw).format).toBe("hlebno-queue-encrypted-v1");
      expect(raw).not.toContain("synthetic@example.invalid");
      expect(raw).not.toContain("demo-reference");
    }
    expect(new OfflineQueue(secureJournal(file), "o1").list()[0]?.clientId).toBe("demo-01");
  });
  it("мигрирует открытые файлы без потери очереди", () => {
    const file = tmp();
    const legacy = JSON.stringify({ "hos_pos_queue:o1": JSON.stringify([{ clientId: "legacy" }]) });
    writeFileSync(file, legacy);
    writeFileSync(file + ".bak", legacy);
    expect(new OfflineQueue(secureJournal(file), "o1").list()[0]?.clientId).toBe("legacy");
    for (const path of [file, file + ".bak"]) expect(readFileSync(path, "utf8")).not.toContain("legacy");
  });
  it("не изменяет очередь без системной защиты", () => {
    const file = tmp();
    const original = JSON.stringify({ "hos_pos_queue:o1": "[]" });
    writeFileSync(file, original);
    expect(() => new Journal(file, { ...testCrypter, available: () => false })).toThrow("недоступно");
    expect(readFileSync(file, "utf8")).toBe(original);
  });
  it("не подменяет обе недоступные копии пустой очередью", () => {
    const file = tmp();
    secureJournal(file).setItem("hos_pos_queue:o1", "[]");
    const original = readFileSync(file, "utf8");
    expect(() => new Journal(file, { ...testCrypter, decrypt() { throw new Error("не тот профиль"); } })).toThrow("Обе копии");
    expect(readFileSync(file, "utf8")).toBe(original);
  });
  it("резерв не возвращает подтверждённый чек", () => {
    const file = tmp();
    const q = new OfflineQueue(secureJournal(file), "o1");
    q.add({ clientId: "confirmed", payload: {} });
    q.remove("confirmed");
    writeFileSync(file, "{обрыв записи");
    expect(new OfflineQueue(secureJournal(file), "o1").list()).toEqual([]);
  });
  it("одинаковый clientId в очередь дважды не попадает", () => {
    const q = new OfflineQueue(secureJournal(tmp()), "o1");
    q.add({ clientId: "a", payload: 1 }); q.add({ clientId: "a", payload: 1 });
    expect(q.list()).toHaveLength(1);
  });
});

describe("отправка очереди", () => {
  it("нет связи: чеки остаются, после связи уходят по одному разу", async () => {
    const j = secureJournal(tmp()); const s = fakeServer();
    const q = new OfflineQueue(j, "o1");
    for (const id of ["a", "b", "c"]) q.add({ clientId: id, payload: { clientId: id } });
    s.setDown(true);
    expect((await flushJournal(j, s.send)).queued).toBe(3);
    expect(s.receipts.size).toBe(0);
    s.setDown(false);
    const r = await flushJournal(j, s.send);
    expect(r).toMatchObject({ sent: 3, queued: 0 });
    expect(s.receipts.size).toBe(3);
  });
  it("повторная и одновременная отправка не создаёт дублей", async () => {
    const j = secureJournal(tmp()); const s = fakeServer();
    new OfflineQueue(j, "o1").add({ clientId: "a", payload: { clientId: "a" } });
    // страница и программа отправили один и тот же чек одновременно, потом ещё раз после «сбоя» удаления
    const copy = secureJournal(join(mkdtempSync(join(tmpdir(), "kassa-")), "x.json"));
    copy.setItem("hos_pos_queue:o1", j.getItem("hos_pos_queue:o1")!);
    await Promise.all([flushJournal(j, s.send), flushJournal(copy, s.send)]);
    await flushJournal(copy, s.send);
    expect(s.receipts.size).toBe(1);
  });
  it("отказ сервера по данным не блокирует остальные чеки и остаётся на разбор", async () => {
    const j = secureJournal(tmp()); const s = fakeServer();
    const q = new OfflineQueue(j, "o1");
    q.add({ clientId: "a", payload: { clientId: "a", bad: true } });
    q.add({ clientId: "b", payload: { clientId: "b" } });
    const r = await flushJournal(j, s.send);
    expect(r).toMatchObject({ sent: 1, failed: 1, queued: 0, rejected: 1 });
    expect([...s.receipts.keys()]).toEqual(["b"]);
  });
  it("очереди разных точек не смешиваются", async () => {
    const j = secureJournal(tmp()); const s = fakeServer();
    new OfflineQueue(j, "o1").add({ clientId: "a", payload: { clientId: "a" } });
    new OfflineQueue(j, "o2").add({ clientId: "b", payload: { clientId: "b" } });
    expect(queueCounts(j).queued).toBe(2);
    await flushJournal(j, s.send);
    expect(queueCounts(j).queued).toBe(0);
  });
  it("5xx, 401 и 429 — повторить позже, 4xx — отказ", () => {
    for (const c of [500, 503, 401, 403, 429]) expect(() => classifyResponse(c, "")).toThrow();
    expect(classifyResponse(409, "x")).toEqual({ rejected: "x" });
    expect(classifyResponse(200, "")).toBe("sent");
  });
});

describe("индикатор и настройки", () => {
  it("текст индикатора", () => {
    expect(statusText({ online: false, queued: 3 })).toBe("Офлайн, 3 чека в очереди");
    expect(statusText({ online: false, queued: 5 })).toBe("Офлайн, 5 чеков в очереди");
    expect(statusText({ online: false, queued: 21 })).toBe("Офлайн, 21 чек в очереди");
    expect(statusText({ online: true, queued: 0 })).toBeNull();
    expect(statusText({ online: true, queued: 2, rejected: 1 })).toContain("отказов сервера: 1");
  });
  it("адрес сервера: только https (http — лишь для локальной отладки)", () => {
    expect(normalizeServerUrl(" https://hlebno-demo.vercel.app/pos ")).toBe("https://hlebno-demo.vercel.app");
    expect(() => normalizeServerUrl("http://example.com")).toThrow();
    expect(() => normalizeServerUrl("не адрес")).toThrow();
  });
  it("PIN выхода хранится хэшем", () => {
    const h = hashPin("4821");
    expect(JSON.stringify(h)).not.toContain("4821");
    expect(checkPin("4821", h)).toBe(true);
    expect(checkPin("1234", h)).toBe(false);
    expect(checkPin("", null)).toBe(false);
  });
});
