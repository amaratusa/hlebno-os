import { describe, expect, it } from "vitest";
import { formToPayload, type Field } from "@/components/kit/entity-form";

describe("formToPayload", () => {
  it("включает скрытое юрлицо в тело запроса", () => {
    const fields: Field[] = [
      { name: "categoryId", label: "Статья", type: "select", required: true, options: [{ value: "c1", label: "Комиссии" }] },
      { name: "plannedKop", label: "Плановая сумма", type: "money", required: true },
      { name: "legalEntityId", label: "Юрлицо", type: "select", required: true, options: [{ value: "e1", label: "ООО" }], hidden: true },
      { name: "outletId", label: "Точка", type: "select", options: [{ value: "o1", label: "Петроградская", legalEntityId: "e1" }], allowEmpty: true },
    ];
    const { payload, errors } = formToPayload(fields, {
      categoryId: "c1",
      plannedKop: "10000",
      legalEntityId: "e1",
      outletId: "o1",
    });
    expect(errors).toEqual({});
    expect(payload).toMatchObject({ categoryId: "c1", plannedKop: 1_000_000, legalEntityId: "e1", outletId: "o1" });
  });

  it("не отправляет чаевые без отметки и пишет текст у поля", () => {
    const fields: Field[] = [
      { name: "tipKop", label: "Уже полученная сумма", type: "money", required: true },
      { name: "confirmed", label: "Подтверждение", type: "checkbox", required: true, requiredMessage: "Отметьте, что чаевые получены" },
    ];
    const bad = formToPayload(fields, { tipKop: "150", confirmed: false });
    expect(bad.errors.confirmed).toBe("Отметьте, что чаевые получены");
    expect(bad.payload).not.toHaveProperty("confirmed");
    const ok = formToPayload(fields, { tipKop: "150", confirmed: true });
    expect(ok.errors).toEqual({});
    expect(ok.payload).toMatchObject({ tipKop: 15_000, confirmed: true });
  });

  it("не шлёт null в необязательном posSort и сохраняет введённое число", () => {
    const fields: Field[] = [{ name: "posSort", label: "Порядок на кассе", type: "integer", omitIfEmpty: true }];
    const empty = formToPayload(fields, { posSort: "" });
    expect(empty.errors).toEqual({});
    expect(empty.payload).not.toHaveProperty("posSort");
    expect(formToPayload(fields, { posSort: "4" }).payload.posSort).toBe(4);
    const weight: Field[] = [{ name: "weightGrams", label: "Вес", type: "integer" }];
    expect(formToPayload(weight, { weightGrams: "" }).payload.weightGrams).toBeNull();
  });
});
