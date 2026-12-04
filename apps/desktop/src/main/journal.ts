import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { Crypter } from "./keystore";

const FORMAT = "hlebno-queue-encrypted-v1";
type Entries = Record<string, string>;
type Snapshot = { entries: Entries; legacy: boolean };

function parseEntries(value: unknown): Entries {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((v) => typeof v !== "string")) {
    throw new Error("Повреждён журнал офлайн-чеков");
  }
  return Object.assign(Object.create(null), value) as Entries;
}

export class Journal {
  private data: Entries;

  constructor(private file: string, private crypter: Crypter) {
    if (!crypter.available()) throw new Error("Системное шифрование недоступно. Очередь офлайн-чеков не открыта, файлы не изменены.");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const main = this.read(file);
    const backup = this.read(file + ".bak");
    const snapshot = main ?? backup;
    if (!snapshot && [file, file + ".bak"].some(existsSync)) {
      throw new Error("Обе копии журнала недоступны. Касса остановлена, файлы не изменены.");
    }
    this.data = snapshot?.entries ?? parseEntries({});
    // Старый открытый формат читается только для миграции. Не копируем его на диск.
    // Если пришлось восстановиться, сразу записываем две защищённые копии.
    if (snapshot && (!main || !backup || main.legacy || backup.legacy)) this.persist(this.data);
  }

  private read(file: string): Snapshot | null {
    if (!existsSync(file)) return null;
    try {
      const value = JSON.parse(readFileSync(file, "utf8"));
      if (value?.format === FORMAT) {
        if (typeof value.data !== "string" || !value.data) return null;
        return { entries: parseEntries(JSON.parse(this.crypter.decrypt(Buffer.from(value.data, "base64")))), legacy: false };
      }
      // Старый журнал хранит только ключи очереди; повреждённый новый формат им не считается.
      const legacy = parseEntries(value);
      if (Object.keys(legacy).some((key) => !key.startsWith("hos_pos_queue:"))) return null;
      return { entries: legacy, legacy: true };
    } catch { return null; }
  }

  private atomicWrite(file: string, contents: string) {
    const tmp = file + ".tmp";
    const fd = openSync(tmp, "w", 0o600);
    try {
      if (process.platform !== "win32") chmodSync(tmp, 0o600);
      writeSync(fd, contents);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(tmp, file);
  }

  private persist(entries: Entries) {
    if (!this.crypter.available()) throw new Error("Системное шифрование недоступно");
    const contents = JSON.stringify({ format: FORMAT, data: this.crypter.encrypt(JSON.stringify(entries)).toString("base64") });
    // Резерв содержит тот же снимок: подтверждённые сервером чеки не остаются в старой копии.
    this.atomicWrite(this.file + ".bak", contents);
    this.atomicWrite(this.file, contents);
  }

  getItem(key: string): string | null { return this.data[key] ?? null; }

  setItem(key: string, value: string) {
    const next = parseEntries({ ...this.data, [key]: String(value) });
    this.persist(next);
    this.data = next;
  }

  removeItem(key: string) {
    if (!Object.hasOwn(this.data, key)) return;
    const next = parseEntries(this.data);
    delete next[key];
    this.persist(next);
    this.data = next;
  }

  keys(): string[] { return Object.keys(this.data); }
}
