import type { Prisma } from "@/generated/prisma/client";

export type EdoReceiptIdentity = {
  legalEntityId: string;
  sellerInn: string | null;
  sellerKpp: string | null;
  sellerName: string;
  number: string;
  docDate: Date;
};

/**
 * Один документ в разных каналах имеет одного покупателя, продавца, номер и дату.
 * КПП различает филиалы, если он указан в обеих копиях. В канале без КПП конфликт
 * уходит на разбор, а не превращается во вторую складскую приёмку.
 */
export async function lockEdoIdentity(tx: Prisma.TransactionClient, doc: EdoReceiptIdentity) {
  // Нормализуем ключ PostgreSQL теми же правилами, что и сравнение старых документов.
  // КПП исключён из ключа блокировки: неполная копия должна ждать и полную.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(
    hashtext('hlebno.edo.identity'),
    hashtext(json_build_array(
      ${doc.legalEntityId}::text, ${doc.docDate.toISOString().slice(0, 10)}::text,
      COALESCE(NULLIF(btrim(${doc.sellerInn}::text), ''), lower(btrim(${doc.sellerName}::text))),
      lower(btrim(${doc.number}::text))
    )::text)
  )`;
}

export async function findSameEdoDocument(tx: Prisma.TransactionClient, doc: EdoReceiptIdentity, receivedOtherThan?: string) {
  const match = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "EdoDocument"
    WHERE "legalEntityId" = ${doc.legalEntityId}
      AND "docDate" = ${doc.docDate.toISOString().slice(0, 10)}::date
      AND lower(btrim("number")) = lower(btrim(${doc.number}::text))
      AND (
        (NULLIF(btrim(${doc.sellerInn}::text), '') IS NOT NULL AND btrim("sellerInn") = btrim(${doc.sellerInn}::text))
        OR (NULLIF(btrim(${doc.sellerInn}::text), '') IS NULL AND NULLIF(btrim("sellerInn"), '') IS NULL AND lower(btrim("sellerName")) = lower(btrim(${doc.sellerName}::text)))
      )
      AND (
        NULLIF(btrim(${doc.sellerKpp}::text), '') IS NULL OR NULLIF(btrim("sellerKpp"), '') IS NULL
        OR btrim("sellerKpp") = btrim(${doc.sellerKpp}::text)
      )
      AND (${receivedOtherThan ?? null}::text IS NULL OR ("id" <> ${receivedOtherThan ?? null} AND "receivedAt" IS NOT NULL))
    LIMIT 1
  `;
  return match[0] ?? null;
}
