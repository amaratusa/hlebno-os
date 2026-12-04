import { describe, expect, it } from "vitest";
import { isJournalKey, isPackagedPanel, mayUseCashierBridge } from "../src/shared/ipc-policy";

describe("разделение окон настольной кассы", () => {
  const origin = "https://hlebno.example.invalid";
  const cashier = { cashierWindow: true, topFrame: true, url: origin + "/pos", origin };

  it("главное окно + верхняя страница /pos получают мост кассы", () => {
    expect(mayUseCashierBridge(cashier)).toBe(true);
    expect(mayUseCashierBridge({ ...cashier, url: origin + "/pos/?view=shift" })).toBe(true);
  });

  it("экран покупателя, вложенный фрейм и другие страницы не получают мост", () => {
    expect(mayUseCashierBridge({ ...cashier, cashierWindow: false })).toBe(false);
    expect(mayUseCashierBridge({ ...cashier, topFrame: false })).toBe(false);
    expect(mayUseCashierBridge({ ...cashier, url: origin + "/pos/display" })).toBe(false);
    expect(mayUseCashierBridge({ ...cashier, url: origin + "/login" })).toBe(false);
    expect(mayUseCashierBridge({ ...cashier, url: "https://other.example.invalid/pos" })).toBe(false);
  });

  it("настройки требуют точного локального файла панели", () => {
    const panel = "file:///app/panel/panel.html";
    expect(isPackagedPanel(panel + "?mode=menu", panel)).toBe(true);
    expect(isPackagedPanel("file:///app/panel/display-offline.html", panel)).toBe(false);
    expect(isPackagedPanel("file:///other/panel/panel.html", panel)).toBe(false);
  });

  it("журнал принимает только ключи очереди точки", () => {
    expect(isJournalKey("hos_pos_queue:demo-outlet")).toBe(true);
    expect(isJournalKey("config")).toBe(false);
    expect(isJournalKey("hos_pos_queue:")).toBe(false);
  });
});
