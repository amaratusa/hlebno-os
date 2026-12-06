import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

const keyPattern = /^[A-Za-z0-9_-]{43}$/;
export function gatewayContext(headers: Headers, env = process.env) {
  if (env.STOREFRONT_GATEWAY_ONLY !== "1" || env.DEMO_MODE !== "0") return null;
  const expected = env.STOREFRONT_GATEWAY_KEY ?? "";
  const received = headers.get("x-hlebno-storefront-key") ?? "";
  if (!keyPattern.test(expected) || !keyPattern.test(received) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(received))) return null;
  const ip = headers.get("x-hlebno-client-ip") ?? "";
  if (!isIP(ip) || ip.includes("%")) return null;
  return { ip };
}
