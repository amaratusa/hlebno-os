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
});
