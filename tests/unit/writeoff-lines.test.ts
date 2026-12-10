import { describe, expect, it } from "vitest";
import { writeOffLineIssues } from "@/lib/writeoff-lines";

describe("writeOffLineIssues", () => {
  it("подсвечивает пустой акт и пустую позицию", () => {
    const none = writeOffLineIssues([]);
    expect(none.ok).toBe(false);
    expect(none.formError).toBe("Добавьте хотя бы одну позицию");
    expect(none.focusId).toBe("writeoff-add-line");

    const blank = writeOffLineIssues([{ key: "l1", ref: "", qty: "1", price: "" }]);
    expect(blank.ok).toBe(false);
    expect(blank.errors.l1).toEqual({ ref: "Выберите позицию" });
    expect(blank.focusId).toBe("line-l1-ref");
  });

  it("требует количество и принимает пустую себестоимость как ноль", () => {
    const qty = writeOffLineIssues([{ key: "l1", ref: "milk", qty: "0", price: "abc" }]);
    expect(qty.errors.l1.qty).toBe("Укажите количество больше нуля");
    expect(qty.errors.l1.price).toBe("Укажите себестоимость");
    expect(qty.focusId).toBe("line-l1-qty");
    expect(writeOffLineIssues([{ key: "l1", ref: "milk", qty: "1,5", price: "" }]).ok).toBe(true);
  });
});
