import { describe, expect, it } from "vitest";
import { buildHotNowItems } from "@/lib/site/hot-now";

describe("hot-now («Горячее сейчас»)", () => {
  it("filters tasks by 90-minute window, deduplicates by product, and computes minutesAgo", () => {
    const now = new Date("2027-01-02T12:00:00.000Z");
    const items = buildHotNowItems(
      [
        {
          completedAt: new Date("2027-01-02T11:45:00.000Z"), // 15 min ago
          batchCode: "B-101",
          comment: null,
          product: { id: "p1", siteSlug: "sourdough", name: "Хлеб на закваске", priceKop: BigInt(28000), categoryName: "Хлеб" },
        },
        {
          completedAt: new Date("2027-01-02T11:20:00.000Z"), // older batch of same product
          batchCode: "B-100",
          comment: null,
          product: { id: "p1", siteSlug: "sourdough", name: "Хлеб на закваске", priceKop: BigInt(28000), categoryName: "Хлеб" },
        },
        {
          completedAt: new Date("2027-01-02T10:00:00.000Z"), // 120 min ago -> outside 90 min window
          batchCode: "B-090",
          comment: null,
          product: { id: "p2", siteSlug: "croissant", name: "Круассан", priceKop: BigInt(22000), categoryName: "Выпечка" },
        },
      ],
      now,
      90,
    );

    expect(items).toHaveLength(1);
    expect(items[0].slug).toBe("sourdough");
    expect(items[0].minutesAgo).toBe(15);
    expect(items[0].label).toBe("из печи 15 мин назад");
    expect(items[0].isTest).toBe(false);
  });

  it("returns empty array when no recent production tasks exist", () => {
    expect(buildHotNowItems([], new Date())).toEqual([]);
  });
});
