import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Шифрование: в программе — Electron safeStorage (DPAPI на Windows), в тестах — подделка. */
export interface Crypter { available(): boolean; encrypt(s: string): Buffer; decrypt(b: Buffer): string }

interface Stored { v: 1; enc: boolean; data: string }

/**
 * Ключ кассы (терминала) в профиле программы. На Windows шифруется DPAPI через safeStorage.
 * Если шифрование системой недоступно (например, Linux без связки ключей), ключ лежит в файле с правами 0600 — это видно в status().
 */
export class KeyStore {
  constructor(private file: string, private crypter: Crypter) {}

  save(key: string) {
    mkdirSync(dirname(this.file), { recursive: true });
    const enc = this.crypter.available();
    const st: Stored = { v: 1, enc, data: enc ? this.crypter.encrypt(key).toString("base64") : Buffer.from(key, "utf8").toString("base64") };
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 });
    renameSync(tmp, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* Windows */ }
  }

  load(): string | null {
    try {
      if (!existsSync(this.file)) return null;
      const st = JSON.parse(readFileSync(this.file, "utf8")) as Stored;
      const raw = Buffer.from(st.data, "base64");
      return st.enc ? this.crypter.decrypt(raw) : raw.toString("utf8");
    } catch { return null; }
  }

  clear() { rmSync(this.file, { force: true }); }

  /** Зашифрован ли сохранённый ключ (для показа в настройках). */
  encrypted(): boolean | null {
    try { return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, "utf8")) as Stored).enc : null; } catch { return null; }
  }
}
