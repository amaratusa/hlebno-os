import { describe, expect, it } from "vitest";
import { formatSku, NO_CATEGORY_PREFIX, normalizePrefix, parseSku, pluFromLegacy, suggestPrefix } from "@/lib/catalog/sku";
import { productCategorySchema, productSchema } from "@/lib/schemas-ops";

describe("артикулы", () => {
  it("формат ПРЕФИКС-0001 и разбор", () => {
    expect(formatSku("ХЛ", 1)).toBe("ХЛ-0001");
    expect(formatSku("ВЫП", 12345)).toBe("ВЫП-12345");
    expect(parseSku("КФ-0007")).toEqual({ prefix: "КФ", n: 7 });
    expect(parseSku("DEMO-001")).toEqual({ prefix: "DEMO", n: 1 });
    expect(parseSku("00013")).toBeNull();
    expect(parseSku(null)).toBeNull();
  });

  it("префикс по названию: инициалы, первая буква + согласная, без занятых и зарезервированного", () => {
    expect(suggestPrefix("Хлеб", [])).toBe("ХЛ");
    expect(suggestPrefix("Кофе", [])).toBe("КФ");
    expect(suggestPrefix("Мясная гастрономия", [])).toBe("МГ");
    expect(suggestPrefix("Хлеб", ["ХЛ"])).toBe("ХЛЕ");
    expect(suggestPrefix("Товары", [])).not.toBe(NO_CATEGORY_PREFIX);
    const many = ["ХЛ", "ХЛЕ", "ХЛБ", "ХЛЕБ"];
    expect(suggestPrefix("Хлеб", many)).toMatch(/^ХЛ.?\d$/);
    expect(suggestPrefix("!!!", [])).toMatch(/^[А-ЯЁ]{2,4}$/);
  });

  it("нормализация и проверка префикса в схеме категории", () => {
    expect(normalizePrefix(" хл- ")).toBe("ХЛ");
    expect(productCategorySchema.parse({ name: "Хлеб", skuPrefix: "хл" }).skuPrefix).toBe("ХЛ");
    expect(productCategorySchema.parse({ name: "Хлеб", skuPrefix: "" }).skuPrefix).toBeNull();
    expect(productCategorySchema.safeParse({ name: "Хлеб", skuPrefix: "ХЛЕБЫ" }).success).toBe(false);
    expect(productCategorySchema.safeParse({ name: "Хлеб", skuPrefix: "Х" }).success).toBe(false);
  });

  it("PLU: только цифры; прежний цифровой код становится PLU", () => {
    expect(pluFromLegacy("00013")).toBe("00013");
    expect(pluFromLegacy("DEMO-001")).toBeNull();
    expect(productSchema.safeParse({ name: "x", pluCode: "12a" }).success).toBe(false);
    expect(productSchema.parse({ name: "x", pluCode: "" }).pluCode).toBeNull();
  });
});
