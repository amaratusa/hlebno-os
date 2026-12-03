import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const DEFAULT_SERVER_URL = "https://hlebno-demo.vercel.app";

export interface KassaConfig {
  serverUrl: string;
  autostart: boolean;
  /** Окно для экрана покупателя на втором мониторе. */
  customerDisplay: boolean;
  fiscal: "emulator" | "atol";
  /** scrypt-хэш PIN выхода; PIN в открытом виде не хранится. */
  exitPin: { salt: string; hash: string } | null;
}

export const DEFAULT_CONFIG: KassaConfig = { serverUrl: DEFAULT_SERVER_URL, autostart: true, customerDisplay: true, fiscal: "emulator", exitPin: null };

export function normalizeServerUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new Error("Некорректный адрес сервера"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("Адрес сервера должен начинаться с https://");
  return u.origin;
}

export function hashPin(pin: string, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(pin, salt, 32).toString("hex") };
}

export function checkPin(pin: string, stored: KassaConfig["exitPin"]): boolean {
  if (!stored || !pin) return false;
  const a = Buffer.from(scryptSync(pin, stored.salt, 32).toString("hex"));
  const b = Buffer.from(stored.hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validatePin(pin: string) {
  if (!/^\d{4,8}$/.test(pin)) throw new Error("PIN выхода — от 4 до 8 цифр");
}

export function loadConfig(file: string): KassaConfig {
  try {
    if (existsSync(file)) return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(file, "utf8")) };
  } catch { /* повреждён — берём умолчания */ }
  return { ...DEFAULT_CONFIG };
}

export function saveConfig(file: string, c: KassaConfig) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2));
  renameSync(tmp, file);
}

/** Не отдаём хэш PIN на панель. */
export function publicConfig(c: KassaConfig) {
  const { exitPin, ...rest } = c;
  return { ...rest, hasExitPin: !!exitPin };
}
