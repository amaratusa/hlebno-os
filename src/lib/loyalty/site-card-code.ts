import { createHash } from "node:crypto";

/** Непрозрачный идентификатор карты для QR: номер карты витрины (случайный LD-XXXXXXXX, без ПДн). */
export function siteCardQrPayload(cardNumber: string): string {
  return "ladno:card:" + cardNumber;
}

/** Короткий числовой код карты (8 цифр), стабильный и производный только от номера карты. */
export function siteCardShortCode(cardNumber: string): string {
  const hex = createHash("sha256").update("ladno-card-code:" + cardNumber).digest("hex").slice(0, 12);
  const n = Number(BigInt("0x" + hex) % BigInt(100000000));
  return String(n).padStart(8, "0");
}
