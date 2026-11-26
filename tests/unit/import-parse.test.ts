import { describe, expect, it } from "vitest";
import { mapRows, parseCsv, parseDateCell } from "@/lib/import-parse";

describe("parseCsv", () => {
  it("определяет разделитель и кавычки", () => {
    expect(parseCsv('Дата;Сумма;Назначение\n01.02.2027;"1 500,50";"Оплата; аренда"')).toEqual([["Дата", "Сумма", "Назначение"], ["01.02.2027", "1 500,50", "Оплата; аренда"]]);
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("parseDateCell", () => {
  it("русский формат, ISO, Excel и некорректные даты", () => {
    expect(parseDateCell("05.01.2027")).toBe("2027-01-05");
    expect(parseDateCell("5/1/27")).toBe("2027-01-05");
    expect(parseDateCell("2027-01-05")).toBe("2027-01-05");
    expect(parseDateCell(46392)).toBe("2027-01-05");
    expect(parseDateCell("31.02.2027")).toBeNull();
    expect(parseDateCell("вчера")).toBeNull();
  });
});

describe("mapRows", () => {
  it("выписка со знаковой суммой", () => {
    const r = mapRows(parseCsv("Выписка по счёту\nДата;Сумма;Назначение платежа;Контрагент\n10.01.2027;-12000;Аренда;ИП Иванов\n11.01.2027;5 000,00;Поступление;\n12.01.2027;abc;Ошибка;\n"));
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ date: "2027-01-10", kind: "EXPENSE", amountKop: 1_200_000, description: "Аренда", counterparty: "ИП Иванов" });
    expect(r.rows[1]).toMatchObject({ kind: "INCOME", amountKop: 500_000, counterparty: null });
    expect(r.errors).toEqual([{ line: 5, message: "Не распознана сумма" }]);
  });
  it("выписка с колонками приход/расход и статьёй", () => {
    const r = mapRows([["Дата", "Приход", "Расход", "Описание", "Статья"], ["01.03.2027", "", "250,5", "Мука", "Сырьё"], ["02.03.2027", 1000, "", "Выручка", ""]]);
    expect(r.rows.map((x) => [x.kind, x.amountKop, x.categoryName])).toEqual([["EXPENSE", 25_050, "Сырьё"], ["INCOME", 100_000, null]]);
  });
  it("без заголовков — понятная ошибка", () => {
    expect(mapRows([["a", "b"], ["1", "2"]]).errors[0].message).toMatch(/заголовков/);
  });
});
