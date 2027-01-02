import { describe, expect, it } from "vitest";
import {
  computeNextDeliveryDate,
  computeSubscriptionPricing,
  createSubscriptionSchema,
  isBreadCategory,
  planDueSubscriptionOrders,
} from "@/lib/site/subscription";

describe("subscription («Утренний хлеб»)", () => {
  it("validates morning slots, weekdays, items, and address", () => {
    const ok = createSubscriptionSchema.safeParse({
      items: [{ slug: "sourdough", qty: 2 }],
      weekdays: [1, 3, 5],
      slotStartHour: 8,
      address: "г Санкт-Петербург, ул Парашютная, д 23 к 2",
    });
    expect(ok.success).toBe(true);

    // Evening slot rejected
    const badSlot = createSubscriptionSchema.safeParse({
      items: [{ slug: "sourdough", qty: 1 }],
      weekdays: [1],
      slotStartHour: 18,
      address: "г Санкт-Петербург, ул Парашютная, д 23 к 2",
    });
    expect(badSlot.success).toBe(false);

    // Empty weekdays rejected
    const badDays = createSubscriptionSchema.safeParse({
      items: [{ slug: "sourdough", qty: 1 }],
      weekdays: [],
      slotStartHour: 10,
      address: "г Санкт-Петербург, ул Парашютная, д 23 к 2",
    });
    expect(badDays.success).toBe(false);
  });

  it("computes per-delivery price and 4-week monthly estimate", () => {
    const p = computeSubscriptionPricing(
      [
        { unitPriceKop: BigInt(28000), qty: 2 }, // 560 ₽
        { unitPriceKop: BigInt(34000), qty: 1 }, // 340 ₽
      ],
      3, // 3 days/week -> 12 deliveries/month
    );
    expect(p.goodsKop).toBe(BigInt(90000));
    expect(p.deliveryFeeKop).toBe(BigInt(34900));
    expect(p.pricePerDeliveryKop).toBe(BigInt(124900));
    expect(p.deliveriesPerMonth).toBe(12);
    expect(p.monthlyEstimateKop).toBe(BigInt(124900 * 12));

    // Free delivery over 2000 ₽
    const free = computeSubscriptionPricing([{ unitPriceKop: BigInt(40000), qty: 5 }], 2);
    expect(free.deliveryFeeKop).toBe(BigInt(0));
    expect(free.pricePerDeliveryKop).toBe(BigInt(200000));
  });

  it("computes next delivery date in MSK for selected weekdays", () => {
    // 2027-01-02 is Saturday (ISO 6). Next Monday (ISO 1) is 2027-01-04 08:00 MSK = 05:00 UTC.
    const sat = new Date("2027-01-02T12:00:00.000Z");
    const next = computeNextDeliveryDate([1, 3, 5], 8, sat);
    expect(next.toISOString()).toBe("2027-01-04T05:00:00.000Z");
  });

  it("restricts subscription products to bread category", () => {
    expect(isBreadCategory("Хлеб")).toBe(true);
    expect(isBreadCategory("Выпечка")).toBe(false);
  });

  it("plans due orders only for ACTIVE subscriptions whose nextDeliveryDate has arrived", () => {
    const now = new Date("2027-01-04T06:00:00.000Z");
    const planned = planDueSubscriptionOrders(
      [
        {
          id: "s1",
          number: 1,
          status: "ACTIVE",
          customerId: "c1",
          address: "ул. Парашютная, 23",
          slotStartHour: 8,
          slotEndHour: 10,
          weekdays: [1, 3],
          nextDeliveryDate: new Date("2027-01-04T05:00:00.000Z"),
          items: [{ productId: "p1", slug: "sourdough", name: "Хлеб", qty: 1, unitPriceKop: 28000 }],
          pricePerDeliveryKop: BigInt(62900),
          deliveryFeeKop: BigInt(34900),
          paymentMode: "MOCK_SBERBANK",
        },
        {
          id: "s2",
          number: 2,
          status: "PAUSED",
          customerId: "c1",
          address: "ул. Парашютная, 23",
          slotStartHour: 8,
          slotEndHour: 10,
          weekdays: [1],
          nextDeliveryDate: new Date("2027-01-04T05:00:00.000Z"),
          items: [],
          pricePerDeliveryKop: BigInt(62900),
          deliveryFeeKop: BigInt(34900),
          paymentMode: "MOCK_SBERBANK",
        },
      ],
      now,
    );
    expect(planned).toHaveLength(1);
    expect(planned[0].subscriptionCode).toBe("SUB-1");
    expect(planned[0].paymentMode).toBe("MOCK_SBERBANK");
  });
});
