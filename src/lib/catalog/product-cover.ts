/** Только действие явной публикации создаёт такой тип, не обычная загрузка вложения. */
export const PUBLIC_PRODUCT_COVER = "public-product-cover";

export function isDisplayImage(mime: string, bytes: Uint8Array) {
  const starts = (signature: number[]) => bytes.length >= signature.length && signature.every((v, i) => bytes[i] === v);
  if (mime === "image/jpeg") return starts([0xff, 0xd8, 0xff]);
  if (mime === "image/png") return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mime === "image/webp") return starts([0x52, 0x49, 0x46, 0x46]) && bytes.length >= 12 && [0x57, 0x45, 0x42, 0x50].every((v, i) => bytes[i + 8] === v);
  return false;
}
