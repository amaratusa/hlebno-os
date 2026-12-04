import { describe, expect, it } from "vitest";
import { resolveWeightScan } from "@/lib/pos/weight-scan";

const prefix = "220012300500";
const sum = [...prefix].reduce((total, char, i) => total + Number(char) * (i % 2 ? 3 : 1), 0);
const ean = prefix + String((10 - sum % 10) % 10);
const former = { id: "legacy", sku: "123", barcode: null };
const assigned = { id: "plu", sku: "ХЛ-0001", pluCode: "00123", barcode: null };

describe("выбор товара по весовой этикетке", () => {
  it("сначала смотрит явный PLU, а не первый старый артикул", () => {
    expect(resolveWeightScan(ean, [former, assigned])).toMatchObject({ kind: "found", product: { id: "plu" }, grams: 500 });
  });

  it("при нескольких совпадениях не добавляет товар", () => {
    expect(resolveWeightScan(ean, [assigned, { ...assigned, id: "b", pluCode: "123" }])).toEqual({ kind: "ambiguous" });
    expect(resolveWeightScan(ean, [assigned, { ...former, barcode: ean }])).toEqual({ kind: "ambiguous" });
    expect(resolveWeightScan(ean, [former, { ...former, id: "other", sku: "00123" }])).toEqual({ kind: "ambiguous" });
  });

  it("один прежний код остаётся рабочим", () => {
    expect(resolveWeightScan(ean, [former])).toMatchObject({ kind: "found", grams: 500 });
  });
});
