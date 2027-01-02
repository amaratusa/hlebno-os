import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import { addDays, parseDateOnly, todayMsk } from "@/lib/dates";
import { primaryLegalEntityId } from "./api-auth";

export const vetisConfigured = () => Boolean(process.env.VETIS_API_KEY);
export const crptConfigured = () => Boolean(process.env.CRPT_API_TOKEN);

export interface ParsedDataMatrix {
  valid: boolean;
  gtin: string;
  serial: string;
  rawCode: string;
  error?: string;
}

/**
 * Базовая валидация GS1 DataMatrix (Честный ЗНАК):
 * 01 + 14 цифр GTIN + 21 + серийный номер (от 4 до 20 символов, до разделителя GS/91/92/93 или конца строки).
 */
export function parseDataMatrixCode(rawInput: string): ParsedDataMatrix {
  const cleaned = rawInput.trim().replace(/\s+/g, "");
  if (cleaned.length < 21) {
    return { valid: false, gtin: "", serial: "", rawCode: cleaned, error: "Код слишком короткий (минимум 21 символ GS1 DataMatrix)" };
  }
  const m = /^01(\d{14})21([A-Za-z0-9!"%&'()*+,\-./_:;=?]{4,30})/.exec(cleaned);
  if (!m) {
    return { valid: false, gtin: "", serial: "", rawCode: cleaned, error: "Неверный формат GS1: ожидается 01<14 цифр GTIN>21<серийный номер>" };
  }
  return { valid: true, gtin: m[1], serial: m[2].slice(0, 20), rawCode: cleaned };
}

export async function ensureComplianceDefaults(legalEntityId: string) {
  const [vsdCount, znakCount] = await Promise.all([
    db.mercuryVsd.count({ where: { legalEntityId } }),
    db.chestnyZnakCode.count({ where: { legalEntityId } }),
  ]);

  const today = todayMsk();

  if (vsdCount === 0) {
    await db.mercuryVsd.createMany({
      data: [
        {
          legalEntityId,
          uuid: "VSD-2026-004181",
          supplierName: "ООО «ТЕСТ QA Молочка»",
          supplierInn: "7709876543",
          productName: "Молоко цельное пастеризованное 3,2%",
          volume: "40 л",
          batchCode: "МЛ-2212-01",
          productionDate: parseDateOnly(addDays(today, -1)),
          expiryDate: parseDateOnly(addDays(today, 6)),
          status: "PENDING",
          isMock: true,
        },
        {
          legalEntityId,
          uuid: "VSD-2026-004182",
          supplierName: "ООО «ТЕСТ QA Молочка»",
          supplierInn: "7709876543",
          productName: "Сливки для взбивания 33% и масло 82,5%",
          volume: "18 кг",
          batchCode: "СЛ-2212-04",
          productionDate: parseDateOnly(addDays(today, -2)),
          expiryDate: parseDateOnly(addDays(today, 12)),
          status: "PENDING",
          isMock: true,
        },
        {
          legalEntityId,
          uuid: "VSD-2026-004183",
          supplierName: "Птицефабрика «Росинка»",
          supplierInn: "5024112233",
          productName: "Яйцо куриное столовое С0",
          volume: "360 шт",
          batchCode: "ЯЦ-2112-09",
          productionDate: parseDateOnly(addDays(today, -2)),
          expiryDate: parseDateOnly(addDays(today, 23)),
          status: "PENDING",
          isMock: true,
        },
        {
          legalEntityId,
          uuid: "VSD-2026-004175",
          supplierName: "Ферма «Луга Подмосковья»",
          supplierInn: "5032998877",
          productName: "Форель слабосолёная филе (начинка)",
          volume: "6 кг",
          batchCode: "ФР-2012-02",
          productionDate: parseDateOnly(addDays(today, -3)),
          expiryDate: parseDateOnly(addDays(today, 5)),
          status: "EXTINGUISHED",
          extinguishedAt: new Date(),
          extinguishedByName: "QA Кладовщик",
          isMock: true,
        },
      ],
      skipDuplicates: true,
    });
  }

  if (znakCount === 0) {
    await db.chestnyZnakCode.createMany({
      data: [
        {
          legalEntityId,
          gtin: "04607004891011",
          serial: "5AbC9xQ1",
          rawCode: "0104607004891011215AbC9xQ193dGVz",
          productName: "Молоко 3,2% (1 л, бутылка)",
          category: "DAIRY",
          status: "IN_STOCK",
          isMock: true,
        },
        {
          legalEntityId,
          gtin: "04607004891028",
          serial: "7KpL2mN9",
          rawCode: "0104607004891028217KpL2mN993xYz1",
          productName: "Кефир фермерский 2,5% (0,5 л)",
          category: "DAIRY",
          status: "IN_STOCK",
          isMock: true,
        },
        {
          legalEntityId,
          gtin: "04601234567890",
          serial: "9WtR4vB2",
          rawCode: "0104601234567890219WtR4vB293wTr4",
          productName: "Вода питьевая без газа 0,5 л",
          category: "WATER",
          status: "IN_STOCK",
          isMock: true,
        },
        {
          legalEntityId,
          gtin: "04601234567890",
          serial: "3QrS8pK5",
          rawCode: "0104601234567890213QrS8pK593qRs8",
          productName: "Вода питьевая газированная 0,5 л",
          category: "WATER",
          status: "SOLD",
          soldAt: new Date(),
          retiredAt: new Date(),
          retiredReason: "Продажа на кассе",
          isMock: true,
        },
        {
          legalEntityId,
          gtin: "04609876543214",
          serial: "6LmN1cV8",
          rawCode: "0104609876543214216LmN1cV893lMn1",
          productName: "Морс клюквенный крафтовый 0,33 л",
          category: "DRINKS",
          status: "IN_STOCK",
          isMock: true,
        },
      ],
      skipDuplicates: true,
    });
  }
}

export async function getComplianceDashboard(ctx: AuthCtx) {
  const legalEntityId = primaryLegalEntityId(ctx);
  await ensureComplianceDefaults(legalEntityId);

  const [vsds, codes] = await Promise.all([
    db.mercuryVsd.findMany({
      where: { legalEntityId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
    }),
    db.chestnyZnakCode.findMany({
      where: { legalEntityId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  return {
    vetisMode: vetisConfigured() ? ("live" as const) : ("mock" as const),
    crptMode: crptConfigured() ? ("live" as const) : ("mock" as const),
    stats: {
      vsdPending: vsds.filter((v) => v.status === "PENDING").length,
      vsdExtinguished: vsds.filter((v) => v.status === "EXTINGUISHED").length,
      znakInStock: codes.filter((c) => c.status === "IN_STOCK").length,
      znakSold: codes.filter((c) => c.status === "SOLD").length,
    },
    vsds: vsds.map((v) => ({
      id: v.id,
      uuid: v.uuid,
      supplierName: v.supplierName,
      supplierInn: v.supplierInn ?? "",
      productName: v.productName,
      volume: v.volume,
      batchCode: v.batchCode ?? "",
      productionDate: v.productionDate?.toISOString().slice(0, 10) ?? "",
      expiryDate: v.expiryDate?.toISOString().slice(0, 10) ?? "",
      status: v.status as "PENDING" | "EXTINGUISHED" | "REJECTED",
      extinguishedAt: v.extinguishedAt?.toISOString() ?? null,
      extinguishedByName: v.extinguishedByName ?? null,
      isMock: v.isMock,
    })),
    codes: codes.map((c) => ({
      id: c.id,
      gtin: c.gtin,
      serial: c.serial,
      rawCode: c.rawCode,
      productName: c.productName,
      category: c.category as "DAIRY" | "WATER" | "DRINKS" | "OTHER",
      status: c.status as "IN_STOCK" | "SOLD" | "WRITTEN_OFF",
      retiredAt: c.retiredAt?.toISOString() ?? null,
      retiredReason: c.retiredReason ?? null,
      isMock: c.isMock,
    })),
  };
}
