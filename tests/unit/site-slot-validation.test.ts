import { describe, it, expect } from "vitest";
import { AppError } from "@/server/errors";
import {
  DELIVERY_SLOT_INVALID_MESSAGE,
  DELIVERY_SLOT_TOO_SOON_MESSAGE,
  minDeliveryStartHourToday,
  validateDeliverySlot,
} from "@/lib/delivery/site-slot-validation";

// 2027-01-02 09:10 МСК = 06:10 UTC
const NOW = new Date("2027-01-02T06:10:00.000Z");

function msg(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(400);
    return (err as AppError).message;
  }
  throw new Error("expected error");
}

describe("validateDeliverySlot", () => {
  it("lead time matches header: next full hour after now + 60 min", () => {
    expect(minDeliveryStartHourToday(NOW)).toBe(11); // 09:10 + 60 = 10:10 → 11
    expect(minDeliveryStartHourToday(new Date("2027-01-02T07:00:00.000Z"))).toBe(11); // 10:00 МСК
    expect(minDeliveryStartHourToday(new Date("2027-01-02T05:00:00.000Z"))).toBe(9); // 08:00 МСК
  });

  it("accepts a later slot today and computes end = start + 2h", () => {
    const r = validateDeliverySlot("2027-01-02T12:00:00+03:00", "2027-01-02T14:00:00+03:00", NOW);
    expect(r.day).toBe("today");
    expect(r.end.toISOString()).toBe("2027-01-02T11:00:00.000Z");
  });

  it("rejects a today slot that is too soon", () => {
    expect(msg(() => validateDeliverySlot("2027-01-02T10:00:00+03:00", null, NOW))).toBe(DELIVERY_SLOT_TOO_SOON_MESSAGE);
  });

  it("accepts any grid slot tomorrow, including morning", () => {
    const r = validateDeliverySlot("2027-01-03T10:00:00+03:00", null, NOW);
    expect(r.day).toBe("tomorrow");
  });

  it("rejects slots outside the grid", () => {
    expect(msg(() => validateDeliverySlot("2027-01-03T11:00:00+03:00", null, NOW))).toBe(DELIVERY_SLOT_INVALID_MESSAGE);
    expect(msg(() => validateDeliverySlot("2027-01-03T20:00:00+03:00", null, NOW))).toBe(DELIVERY_SLOT_INVALID_MESSAGE);
    expect(msg(() => validateDeliverySlot("2027-01-03T08:00:00+03:00", null, NOW))).toBe(DELIVERY_SLOT_INVALID_MESSAGE);
    expect(msg(() => validateDeliverySlot("2027-01-03T12:30:00+03:00", null, NOW))).toBe(DELIVERY_SLOT_INVALID_MESSAGE);
  });

  it("rejects end that is not start + 2h", () => {
    expect(msg(() => validateDeliverySlot("2027-01-03T12:00:00+03:00", "2027-01-03T13:00:00+03:00", NOW))).toBe(DELIVERY_SLOT_INVALID_MESSAGE);
  });

  it("rejects past days and days after tomorrow", () => {
    expect(msg(() => validateDeliverySlot("2027-01-01T12:00:00+03:00", null, NOW))).toBe(DELIVERY_SLOT_TOO_SOON_MESSAGE);
    msg(() => validateDeliverySlot("2027-01-04T12:00:00+03:00", null, NOW));
  });

  it("late evening: today's slots are over, tomorrow still works", () => {
    const late = new Date("2027-01-02T17:30:00.000Z"); // 20:30 МСК
    expect(msg(() => validateDeliverySlot("2027-01-02T18:00:00+03:00", null, late))).toBe(DELIVERY_SLOT_TOO_SOON_MESSAGE);
    expect(validateDeliverySlot("2027-01-03T10:00:00+03:00", null, late).day).toBe("tomorrow");
  });
});
