import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** Префикс в `storageKey`: байты лежат в Vercel Blob, а не на локальном диске. */
export const BLOB_KEY_PREFIX = "blob:";

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
};

export function hasPersistentStorage() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export function isBlobKey(storageKey: string) {
  return storageKey.startsWith(BLOB_KEY_PREFIX);
}

export function uploadDir() {
  return path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR ?? "./storage/uploads");
}

export function newRelativeKey(folder: string, mimeType?: string) {
  const ext = (mimeType && EXT_BY_MIME[mimeType]) || "";
  return `${folder}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}${ext}`;
}

function localPath(storageKey: string) {
  const full = path.join(/*turbopackIgnore: true*/ uploadDir(), storageKey);
  if (!full.startsWith(uploadDir() + path.sep)) return null;
  return full;
}

async function streamToBuffer(stream: ReadableStream<Uint8Array>) {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

export async function writeStoredFile(folder: string, data: Uint8Array, contentType: string) {
  const relative = newRelativeKey(folder, contentType);
  if (hasPersistentStorage()) {
    const { put } = await import("@vercel/blob");
    const { url } = await put(relative, Buffer.from(data), {
      access: "private",
      addRandomSuffix: false,
      contentType,
    });
    return BLOB_KEY_PREFIX + url;
  }
  const dest = localPath(relative);
  if (!dest) throw new Error("Некорректный путь хранения");
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, data);
  return relative;
}

export async function readStoredFile(storageKey: string): Promise<Buffer | null> {
  if (isBlobKey(storageKey)) {
    if (!hasPersistentStorage()) return null;
    const { get } = await import("@vercel/blob");
    try {
      const res = await get(storageKey.slice(BLOB_KEY_PREFIX.length), { access: "private" });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      return streamToBuffer(res.stream);
    } catch {
      return null;
    }
  }
  const dest = localPath(storageKey);
  if (!dest) return null;
  return readFile(dest).catch(() => null);
}

export async function deleteStoredFile(storageKey: string) {
  if (isBlobKey(storageKey)) {
    if (!hasPersistentStorage()) return;
    const { del } = await import("@vercel/blob");
    await del(storageKey.slice(BLOB_KEY_PREFIX.length)).catch(() => undefined);
    return;
  }
  const dest = localPath(storageKey);
  if (!dest) return;
  await unlink(dest).catch(() => undefined);
}
