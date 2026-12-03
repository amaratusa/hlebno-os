import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync, copyFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Долговечный журнал «ключ → строка» для офлайн-очереди чеков.
 * Каждая запись: файл пишется во временный, сбрасывается на диск (fsync) и переименовывается;
 * перед этим предыдущая версия сохраняется в .bak. Повреждённый файл не теряет чеки: читается .bak.
 */
export class Journal {
  private data: Record<string, string> = {};
  constructor(private file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.data = this.load();
  }

  private readFile(f: string): Record<string, string> | null {
    try {
      if (!existsSync(f)) return null;
      const v = JSON.parse(readFileSync(f, "utf8"));
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : null;
    } catch {
      return null;
    }
  }

  private load() {
    return this.readFile(this.file) ?? this.readFile(`${this.file}.bak`) ?? {};
  }

  private flush() {
    const tmp = `${this.file}.tmp`;
    const fd = openSync(tmp, "w");
    try {
      writeSync(fd, JSON.stringify(this.data));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (existsSync(this.file)) copyFileSync(this.file, `${this.file}.bak`);
    renameSync(tmp, this.file);
  }

  getItem(k: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null;
  }
  setItem(k: string, v: string) {
    this.data[k] = String(v);
    this.flush();
  }
  removeItem(k: string) {
    if (!(k in this.data)) return;
    delete this.data[k];
    this.flush();
  }
  keys(): string[] {
    return Object.keys(this.data);
  }
}
