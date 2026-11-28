import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Секреты платёжных провайдеров (ключи, пароли, сертификаты) хранятся в БД только зашифрованными (AES-256-GCM)
 * и никогда не отдаются клиенту. Ключ шифрования — PAYMENTS_SECRET_KEY, а если он не задан, SESSION_SECRET.
 */
function key(): Buffer {
  const base = process.env.PAYMENTS_SECRET_KEY || process.env.SESSION_SECRET;
  if (!base) throw new Error("Не задан PAYMENTS_SECRET_KEY (или SESSION_SECRET): секреты провайдеров хранить нельзя");
  return createHash("sha256").update(`hos-payments-v1:${base}`).digest();
}

export type SecretMap = Record<string, Record<string, string>>;

export function encryptSecrets(map: SecretMap): string | null {
  const nonEmpty = Object.values(map).some((v) => Object.keys(v).length > 0);
  if (!nonEmpty) return null;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(map), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptSecrets(enc: string | null | undefined): SecretMap {
  if (!enc) return {};
  const [v, iv, tag, data] = enc.split(".");
  if (v !== "v1" || !iv || !tag || !data) return {};
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8")) as SecretMap;
  } catch {
    // Ключ сменили или запись повреждена: считаем, что секреты не заданы (нужно ввести заново).
    return {};
  }
}
