import type { NextRequest } from "next/server";
import { enforceSiteLimit, siteError, siteJson, siteOptions } from "@/server/services/site-api";
import { requestSiteTelegramCode } from "@/server/site/telegram-auth";

export const OPTIONS = siteOptions;

export async function POST(req: NextRequest) {
  try {
    await enforceSiteLimit(req, "tg-auth-request", 20, 900_000);
    const body = await req.json().catch(() => ({}));
    return siteJson(req, await requestSiteTelegramCode(body));
  } catch (err) {
    return siteError(req, err);
  }
}
