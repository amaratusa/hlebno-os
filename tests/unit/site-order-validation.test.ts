import { describe, it, expect } from "vitest";
import { AppError } from "@/server/errors";
import {
  DELIVERY_ADDRESS_REQUIRED_MESSAGE,
  DELIVERY_CASH_FORBIDDEN_MESSAGE,
  parseAndValidateSiteOrder,
} from "@/lib/delivery/site-order-validation";

const BASE_DELIVERY = {
  items: [{ slug: "croissant", qty: 2 }],
  method: "delivery" as const,
  name: "Анна",
  phone: "+79991234567",
  address: "г Санкт-Петербург, пр-кт Авиаконструкторов, д 10, кв. 12",
  addressLat: 60.0142,
  addressLng: 30.2518,
  paymentMethod: "sbp" as const,
};

function expectBadRequest(fn: () => unknown, expectedMessage: string) {
  try {
    fn();
    expect.fail("Expected AppError(400) to be thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(appErr.status).toBe(400);
    expect(appErr.message).toBe(expectedMessage);
  }
}

describe("parseAndValidateSiteOrder", () => {
  it("accepts delivery with a real address, valid coordinates, and online payment", () => {
    const res = parseAndValidateSiteOrder(BASE_DELIVERY);
    expect(res.isDelivery).toBe(true);
    expect(res.address).toBe(BASE_DELIVERY.address);
    expect(res.addressLat).toBe(60.0142);
    expect(res.addressLng).toBe(30.2518);
    expect(res.paymentMethod).toBe("sbp");
  });

  it("defaults missing paymentMethod on delivery to card (never cash)", () => {
    const { paymentMethod: _omitted, ...withoutPay } = BASE_DELIVERY;
    const res = parseAndValidateSiteOrder(withoutPay);
    expect(res.paymentMethod).toBe("card");
  });

  it("rejects delivery without address, empty string, short string, or demo placeholder", () => {
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, address: undefined }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, address: "   " }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, address: "ул." }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, address: "ул. Примерная, 10" }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () =>
        parseAndValidateSiteOrder({
          ...BASE_DELIVERY,
          address: "ул. Примерная, 10, Приморский район",
        }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
  });

  it("rejects delivery with missing, null, non-finite, out-of-range, or (0, 0) coordinates", () => {
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: undefined, addressLng: undefined }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: null, addressLng: 30.25 }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: 0, addressLng: 0 }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: 91, addressLng: 30.25 }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: 60.01, addressLng: -181 }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: Number.NaN, addressLng: 30.25 }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, addressLat: "60.01", addressLng: "30.25" }),
      DELIVERY_ADDRESS_REQUIRED_MESSAGE,
    );
  });

  it("rejects cash payment for delivery (lowercase and uppercase)", () => {
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, paymentMethod: "cash" }),
      DELIVERY_CASH_FORBIDDEN_MESSAGE,
    );
    expectBadRequest(
      () => parseAndValidateSiteOrder({ ...BASE_DELIVERY, paymentMethod: "CASH" }),
      DELIVERY_CASH_FORBIDDEN_MESSAGE,
    );
  });

  it("allows pickup without address/coordinates and with cash payment", () => {
    const res = parseAndValidateSiteOrder({
      items: [{ slug: "sourdough", qty: 1 }],
      method: "pickup",
      name: "Иван",
      phone: "+79990001122",
      paymentMethod: "cash",
    });
    expect(res.isDelivery).toBe(false);
    expect(res.address).toBeNull();
    expect(res.addressLat).toBeNull();
    expect(res.addressLng).toBeNull();
    expect(res.paymentMethod).toBe("cash");
  });
});
