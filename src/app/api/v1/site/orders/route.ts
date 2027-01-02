import type { NextRequest } from "next/server";
import { unauthorized } from "@/server/errors";
import {
  createSiteOrder,
  enforceSiteLimit,
  getSiteSessionAccount,
  listSiteOrders,
  siteError,
  siteJson,
  siteOptions,
} from "@/server/services/site-api";

export const OPTIONS = siteOptions;

export async function GET(req: NextRequest) {
  try {
    const acc = await getSiteSessionAccount(req);
    if (!acc) throw unauthorized("Требуется вход в аккаунт");
    return siteJson(req, await listSiteOrders(acc));
  } catch (err) {
    return siteError(req, err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "orders", 30, 900_000);
    const acc = await getSiteSessionAccount(req);
    const body = await req.json().catch(() => ({}));
    const qaTime = req.headers.get("x-qa-time");
    return siteJson(req, await createSiteOrder(acc, body, qaTime), 201);
  } catch (err) {
    return siteError(req, err);
  }
}
